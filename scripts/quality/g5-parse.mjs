// 只走本地管道。沿用实际两半解析器对 JSON 提前闭合、字段错层的恢复规则。
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createJiti } from "jiti";
// 独立子进程只向标准输出写末尾的 JSON，屏蔽临床模块的遥测，避免混入审计结果。
console.log = console.info = () => {};
const jiti = createJiti(import.meta.url, { alias: {
  "@": resolve("src"), "server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js"),
} });
const { parseM03TcmHalf, parseM03WesternHalf } = await jiti.import("../../src/lib/m03-parallel-merge.ts");
const { sanitizeAndParseModelJson } = await jiti.import("../../src/lib/model-json-sanitize.ts");
const object = value => value && typeof value === "object" && !Array.isArray(value);

// 回执只有摘要。先用与运行时相同的格式读取、底稿提取、定向拼接和单味修复重算每一步。
// 调用方另用未经归一的模型原文还原逐句来源，不能把校验器补的默认字段当成模型回答。
const sha = text => createHash("sha256").update(text).digest("hex");
// 回执签的是复核入口对象。另保留未清洗原稿及其摘要，重放时只接受可逐项证明的差异。
function reviewInput(part, value, content, pipeline) {
  if (part !== "tcm") return;
  const clusters = value?.pathogenesis?.symptomClusters;
  const clamp = Array.isArray(clusters) && clusters.some(row => Array.isArray(row?.symptoms) && row.symptoms.length > 8);
  const direction = value?.overview?.recommendedFormulaDirection;
  const copy = pipeline === "v2" && typeof direction === "string" && direction.trim().length > 0
    && value?.therapy?.recommendedFormulaDirection === direction;
  if (!clamp && !copy) return;
  const {checkNonStrictStructuredContent} = jiti("../../src/lib/model-response-format.ts");
  const checked = checkNonStrictStructuredContent("m03_tcm", content);
  const symptomTag = "max_items:/pathogenesis/symptomClusters/N/symptoms";
  const copyTag = "stripped_unknown_key:/therapy/recommendedFormulaDirection";
  if (checked.violations.length || checked.repairs.some(r => r !== symptomTag && r !== copyTag)
      || checked.repairs.includes(symptomTag) !== clamp
      || checked.repairs.filter(r => r === copyTag).length !== Number(copy)) return;
  const prefix = structuredClone(value);
  // 选方方向只能来自 overview。错位的副本不作证，不补缺失值，不消解冲突。
  if (copy) delete prefix.therapy.recommendedFormulaDirection;
  if (clamp) {
    for (const row of prefix.pathogenesis.symptomClusters) {
      if (!Array.isArray(row?.symptoms) || !row.symptoms.every(x => typeof x === "string")) return;
      row.symptoms = row.symptoms.slice(0, 8);
    }
  }
  if (JSON.stringify(prefix) !== checked.content) return;
  return { digest:sha(checked.content), value:prefix };
}

// collectM03ParallelWesternHalf 先解析独立半稿。非严格模型解析失败时先走全文
// 清洗，再走解析后的对象校验。回执签的是复核入口的对象，不能用清洗后的值
// 替代证据。另从截获稿恢复只修过 JSON 语法的对象，交给 Python 逐叶核对。
function westernInput(content, finishReason, {model,task}) {
  if (typeof model !== "string" || !model.trim()) return null;
  const {textModelCapabilities} = jiti("../../src/lib/text-model-capabilities.ts");
  const {supportsStrictJsonSchema,supportsStrictToolRetry,structuredValueFromToolArguments,
    checkNonStrictStructuredContent,checkNonStrictStructuredValue} = jiti("../../src/lib/model-response-format.ts");
  const kind = "m03_western";
  if (textModelCapabilities(model).family === "unknown") return null;
  const strict = supportsStrictJsonSchema(model);
  const repairs = [];
  if (task === "submit_m03_western") {
    if (finishReason !== "tool_calls" || !supportsStrictToolRetry(model,kind)) return null;
    const mapped = structuredValueFromToolArguments(kind,content);
    if (!object(mapped?.value)) return null;
    // 无法在工具入参原对象上逐字段核实的包装、空值映射，暂不计入证据。
    const raw = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true});
    if (!raw.ok || JSON.stringify(raw.value) !== JSON.stringify(mapped.value)) return null;
    content = JSON.stringify(mapped.value);
    repairs.push(...mapped.repairs);
  } else if (task !== (strict ? kind : null) || finishReason !== "stop") return null;
  let parsed = parseM03WesternHalf(content);
  let raw = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:false,allowCompleteTruncated:true});
  if (!raw.ok) raw = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true,allowCompleteTruncated:true});
  if (parsed.status === "unparseable" && !strict) {
    const completed = checkNonStrictStructuredContent(kind,content);
    if (completed.repairs.length) {
      content = completed.content;
      repairs.push(...completed.repairs);
      parsed = parseM03WesternHalf(content);
    } else {
      const fallback = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true});
      if (fallback.ok) {
        raw = fallback;
        content = fallback.text;
        repairs.push(...fallback.repairs);
        parsed = parseM03WesternHalf(content);
      }
    }
  }
  if (!raw.ok || !object(raw.value) || !object(parsed.value)) return null;
  const checked = checkNonStrictStructuredValue(kind,parsed.value);
  if (checked.violations.length) return null;
  if (checked.repairs.length) {
    content = checked.content;
    repairs.push(...checked.repairs);
  }
  const accepted = parseM03WesternHalf(content);
  if (!object(accepted.value?.westernDiagnosis)) return null;
  return {part:"western",value:raw.value,digest:sha(JSON.stringify(raw.value)),
    reviewInput:{value:accepted.value,digest:sha(JSON.stringify(accepted.value)),repairs,
      relocated:parsed.relocatedFields}};
}

// 提案入口的三类删行早于编译器台账。repairs 里的 /N 已经没有下标，而且同一行可以
// 触发多条错误。用同版校验器逐条复算，然后按原序重建整个数组，与实际清洗结果逐字比。
const proposalRows = ["modifications","patentAndWestern","tcmTreatments"];
const owner = (proposal, field) => field === "tcmTreatments" ? proposal.nonPharma : proposal;
function sourceRows(raw, working, field, repairs) {
  const treatment = field === "tcmTreatments";
  if (treatment && Object.hasOwn(raw,"nonPharma") && Object.hasOwn(raw.candidate,"nonPharma")) {
    const primary = raw.nonPharma, extra = raw.candidate.nonPharma;
    if (process.env.CDSS_PIPELINE !== "v2" || !object(primary) || !object(extra) ||
        Object.hasOwn(working.candidate, "nonPharma") || Object.hasOwn(raw, field)) return null;
    const lift = isDeepStrictEqual(primary,{});
    const selected = lift ? extra : primary;
    const careShadow = lift ? "lifted_m04_nonempty_object:nonPharma" :
      isDeepStrictEqual(extra,{}) ? "removed_m04_empty_shadow:nonPharma" :
      isDeepStrictEqual(primary,extra) ? "removed_m04_identical_shadow:nonPharma" : null;
    const tags = repairs.filter(r => r.endsWith(":nonPharma"));
    if (!careShadow || tags.length !== 1 || tags[0] !== careShadow ||
        !isDeepStrictEqual(working.nonPharma,selected)) return null;
    return {items:selected[field], careShadow};
  }
  const standard = treatment ? (raw.nonPharma ?? raw.candidate.nonPharma) : raw;
  const misplaced = treatment ? raw : raw.candidate;
  const primary = standard?.[field], other = misplaced[field];
  if (primary === undefined) return {items:other === undefined ? [] : other};
  if (other === undefined) return {items:primary};
  // 同键两处出现时，旧入口可能把整组非空行当成多余键删除。仅接受同版校验器
  // 明确完成的归位，不能凭清洗后的空数组或 stripped_unknown_key 猜原行归属。
  if (process.env.CDSS_PIPELINE !== "v2" || !Array.isArray(primary) || !Array.isArray(other) ||
      (primary.length && other.length) || Object.hasOwn(treatment ? working : working.candidate,field)) return null;
  const shadow = (other.length ? "lifted_m04_nonempty_array:" : "removed_m04_empty_shadow:") + field;
  const tags = repairs.filter(r => r === "lifted_m04_nonempty_array:"+field || r === "removed_m04_empty_shadow:"+field);
  if (tags.length !== 1 || tags[0] !== shadow) return null;
  return {items:other.length ? other : primary, shadow};
}

function rowLimit(schema, field) {
  const resolve = node => node?.$ref ? (schema.$defs ?? schema.definitions)?.[node.$ref.split("/").at(-1)] : node;
  const property = (parent,name,type) => {
    const node = resolve(parent?.properties?.[name]);
    if (!Array.isArray(node?.anyOf)) return node;
    const choices = node.anyOf.map(resolve).filter(n => (Array.isArray(n?.type) ? n.type : [n?.type]).includes(type));
    return choices.length === 1 ? choices[0] : undefined;
  };
  const holder = field === "tcmTreatments" || field === "precautions" ? property(schema,"nonPharma","object") : schema;
  return property(holder,field,"array")?.maxItems;
}

function replayRows(raw, working, checked, format) {
  const { repairs, precautionDrops } = checked;
  const schema = format.providerJsonSchemaForTask("m04_proposal");
  const rows = {};
  const tail = "max_items:/nonPharma/precautions";
  const safety = "filtered_m04_precautions";
  if (repairs.includes(safety) || precautionDrops) {
    // 不读采纳回执。每条单独放在第一位过真实编译器，验证删除原因和是否真会丢弃；
    // 再用整组原文复核顺序，保证前面的剔除给后面的合规告知留出名额。
    const a = raw.nonPharma?.precautions, b = working.nonPharma?.precautions;
    const limit = rowLimit(schema,"precautions");
    if (process.env.CDSS_PIPELINE !== "v2" || limit !== 6 || !Array.isArray(a) || a.length <= limit ||
        Object.hasOwn(raw.candidate,"nonPharma") || Object.hasOwn(raw.candidate,"precautions") ||
        Object.hasOwn(raw,"precautions") || !Array.isArray(b) || !Array.isArray(precautionDrops)) return null;
    const compiler = jiti("../../src/lib/m04-proposal-compiler.ts");
    const normalize = compiler.m04CompilerTestHooks.normalizeSubmittedPrecautions;
    const kept = [], dropped = [];
    for (const [index,item] of a.entries()) {
      if (typeof item !== "string" || item.trim().length < 2 || item.length > 200) return null;
      const issue = compiler.m04PrecautionSafetyIssue(item.trim());
      if (!isDeepStrictEqual(normalize([item]),issue ? [] : [item.trim()])) return null;
      if (issue || kept.length === limit) dropped.push({index,reason:issue ?? "max_items",digest:sha(JSON.stringify(item))});
      else kept.push(index);
    }
    if (repairs.filter(r=>r===safety).length !== Number(dropped.some(r=>r.reason!=="max_items")) ||
        repairs.filter(r=>r===tail).length !== Number(dropped.some(r=>r.reason==="max_items")) ||
        !isDeepStrictEqual(b,kept.map(i=>a[i])) || !isDeepStrictEqual(normalize(a),normalize(b)) ||
        !isDeepStrictEqual(dropped,precautionDrops)) return null;
    rows.precautions = {kept,dropped};
  } else if (repairs.includes(tail)) {
    // 只为原位、原序的完整前缀建证。被截掉的每一条都须在上层单独阻断。
    const a = raw.nonPharma?.precautions, b = working.nonPharma?.precautions;
    const limit = rowLimit(schema,"precautions");
    if (process.env.CDSS_PIPELINE !== "v2" || Object.hasOwn(raw.candidate,"nonPharma") ||
        Object.hasOwn(raw,"precautions") || repairs.filter(r => r === tail).length !== 1 ||
        !Number.isSafeInteger(limit) || limit < 1 || !Array.isArray(a) || a.length <= limit ||
        !a.every(x=>typeof x==="string" && x.trim()) || !isDeepStrictEqual(b,a.slice(0,limit))) return null;
    rows.precautions = {kept:b.map((_,i)=>i),dropped:a.slice(limit).map((item,i)=>({
      index:limit+i,reason:"max_items",digest:sha(JSON.stringify(item)),
    }))};
  }
  if (repairs.some(r => r.startsWith("max_items:") &&
      !["max_items:/modifications","max_items:/patentAndWestern","max_items:/nonPharma/tcmTreatments",tail].includes(r))) return null;
  for (const field of proposalRows) {
    const source = sourceRows(raw,working,field,repairs);
    const before = source?.items;
    const after = owner(working,field)?.[field];
    if (!Array.isArray(before) || !Array.isArray(after)) return null;
    const path = field === "tcmTreatments" ? "/nonPharma/tcmTreatments" : "/"+field;
    const clamped = repairs.includes("max_items:"+path);
    const limit = clamped ? rowLimit(schema,field) : before.length;
    if (!Number.isSafeInteger(limit) || limit < 0 || (clamped && limit >= before.length)) return null;
    const kept = [], dropped = [], rebuilt = [];
    for (const [index,item] of before.entries()) {
      const discard = reason => dropped.push({index,reason,digest:sha(JSON.stringify(item))});
      if (index >= limit) { discard("max_items"); continue; }
      const one = structuredClone(working);
      owner(one,field)[field] = [item];
      const check = format.checkNonStrictStructuredValue("m04_proposal",one);
      if (check.violations.length) return null;
      const cleaned = owner(JSON.parse(check.content),field)?.[field];
      if (!Array.isArray(cleaned) || cleaned.length > 1) return null;
      if (!cleaned.length) {
        if (!check.repairs.length) return null;
        discard("schema");
      } else {
        kept.push(index);
        rebuilt.push(cleaned[0]);
      }
    }
    if (JSON.stringify(rebuilt) !== JSON.stringify(after)) return null;
    rows[field] = {kept,dropped,...(source.shadow ? {shadow:source.shadow} : {}),
      ...(source.careShadow ? {careShadow:source.careShadow} : {})};
  }
  return rows;
}

function replayPrescription(raw, normalized, steps) {
  if (typeof raw !== "string" || !Array.isArray(steps) || steps.length > 2 || (!steps.length && !normalized)) return null;
  const format = jiti("../../src/lib/model-response-format.ts");
  const checked = format.checkNonStrictStructuredContent("m04_proposal",raw);
  const changed = !checked.violations.length && checked.content !== raw;
  if (changed ? normalized !== sha(checked.content) : normalized !== undefined) return null;
  let current = changed ? checked.content : raw;
  let rows;
  if (changed) {
    let original = sanitizeAndParseModelJson(raw, { allowTrimExtraClosers:false, allowCompleteTruncated:true });
    if (!original.ok) original = sanitizeAndParseModelJson(raw, { allowTrimExtraClosers:true, allowCompleteTruncated:true });
    if (!original.ok || !object(original.value?.candidate)) return null;
    const working = JSON.parse(current);
    rows = replayRows(original.value, working, checked, format);
    if (!rows) return null;
  }
  // 与 takeM04ReferenceCaseUse 一致。这是入口之后单独的一步，不能用于吻合 normalized。
  const parsed = sanitizeAndParseModelJson(current,{allowTrimExtraClosers:true});
  if (!parsed.ok || !object(parsed.value?.candidate)) return null;
  if (Object.hasOwn(parsed.value,"referenceCaseUse") && (changed || !steps.length || sha(current) !== steps[0].base)) {
    const remaining = {...parsed.value};
    delete remaining.referenceCaseUse;
    current = JSON.stringify(remaining);
  }
  // 没有拼接的回执 digest 钉住胜出模型的原始字节，而非清洗稿。
  if (!steps.length) return {digest:sha(raw), normalized, rows, value:JSON.parse(current)};
  const { m04CandidatePatchBase, spliceM04CandidatePatch, stabilizeM04DoseOnlyRepair } = jiti("../../src/lib/structured-clinical-repair.ts");
  for (const { response, base, patch, result, doseIndex, model } of steps) {
    if (sha(current) !== base || typeof response !== "string" || sha(response) !== patch) return null;
    if (doseIndex !== null && (!Number.isSafeInteger(doseIndex) || doseIndex < 0)) return null;
    const proposal = m04CandidatePatchBase(current);
    if (!proposal) return null;
    let text = response;
    if (typeof model === "string" && model && !format.supportsStrictJsonSchema(model)) {
      const check = format.checkNonStrictStructuredContent("m04_candidate_patch",response);
      if (!check.violations.length) text = check.content;
    }
    const spliced = spliceM04CandidatePatch(proposal,text);
    if (!spliced) return null;
    const reason = "m04_candidate_0_herb_"+doseIndex+"_dose_sanity_ceiling";
    const merged = doseIndex === null ? spliced : stabilizeM04DoseOnlyRepair(current,spliced,reason);
    // 整稿重试走的是原样剂量修复，未走候选补丁校验。两条路径都须精确吻合结果摘要。
    if (merged && sha(merged) === result) current = merged;
    else if (doseIndex !== null) {
      const direct = stabilizeM04DoseOnlyRepair(current,response,reason);
      if (!direct || sha(direct) !== result) return null;
      current = direct;
    } else return null;
  }
  return {digest:sha(current), normalized, rows, value:JSON.parse(current)};
}

function parseRow({ stage, content, revision, finishReason, base, fields, withPatch, normalized, westernTransport, pipeline }) {
  if (stage === "m04_duplicate_herbs") {
    // 只给采纳原稿，不给交付行和预期下标。以引用身份复核每次替换，再与整方实际入口核对。
    if (pipeline !== "v2" || !Array.isArray(content) || content.length < 2 || content.length > 50 ||
        content.some(row => !object(row) || typeof row.name !== "string" || !row.name)) return null;
    const { rewriteAllowed } = jiti("../../src/lib/pipeline-policy.ts");
    if (rewriteAllowed("mc.herbRows")) return null;
    const { canonicalTcmHerbIdentity } = jiti("../../src/lib/tcm-herb-canonical-identity.ts");
    const { normalizeM04DraftCandidate, m04CompilerTestHooks } = jiti("../../src/lib/m04-proposal-compiler.ts");
    const merge = rows => m04CompilerTestHooks.mergeSameIdentityHerbRows(rows, true);
    const digest = sha(JSON.stringify(content));
    const normalized = [], winners = [], steps = [], slots = new Map();
    for (const [index, row] of content.entries()) {
      const one = normalizeM04DraftCandidate({herbs:[row]})?.herbs;
      if (!Array.isArray(one) || one.length !== 1 || one[0]?.name !== row.name ||
          canonicalTcmHerbIdentity(row.name) !== row.name) return null;
      normalized.push(one[0]);
      if (!slots.has(row.name)) {
        slots.set(row.name,winners.length);
        winners.push(index);
        continue;
      }
      const slot = slots.get(row.name);
      const prior = winners[slot];
      const pair = merge([normalized[prior],normalized[index]]);
      if (!Array.isArray(pair) || pair.length !== 1) return null;
      const kept = normalized.indexOf(pair[0]);
      if (kept !== prior && kept !== index) return null;
      winners[slot] = kept;
      steps.push({prior,index,slot,kept});
    }
    const merged = merge(normalized);
    const whole = normalizeM04DraftCandidate({herbs:content})?.herbs;
    if (!steps.length || !Array.isArray(merged) || merged.length !== winners.length ||
        winners.some((index,slot) => merged[slot] !== normalized[index]) ||
        JSON.stringify(merged) !== JSON.stringify(whole) || sha(JSON.stringify(content)) !== digest) return null;
    return {digest,normalized,winners,steps};
  }
  if (stage === "formula_label") {
    // 只给被采纳稿、已核实未改变的组成、M03 锁定背景。待核方名不发给重算器。
    const text = x => typeof x === "string" && x.trim() && x === x.trim();
    if (!object(content) || !text(content.name) || !text(content.formulaAnalysis) ||
        !object(base) || !text(base.tcmDiseaseName) || !text(base.primarySyndrome) ||
        !Array.isArray(base.recommendedFormulaNames) || !base.recommendedFormulaNames.every(text) ||
        !Array.isArray(fields) || fields.length < 1 || fields.length > 80 ||
        !fields.every(text) || new Set(fields).size !== fields.length) return null;
    const { V2_KEEP } = jiti("../../src/lib/pipeline-mode.ts");
    if (!V2_KEEP.has("ds.originalLabel")) return null;
    const digest = sha(JSON.stringify([base,content,fields]));
    if (/^本例辨证组方(?:加减)?$/u.test(content.name)) return { digest, label:"自拟方", kind:"self" };
    if (!content.name.endsWith("加减") || /去原方|去[^，,。；;]{1,8}之|易之|以[^，,。；;]{1,6}易/u.test(content.formulaAnalysis)) return null;
    const { candidateIsOriginalFormula } = jiti("../../src/lib/delivered-surface.ts");
    const { formulaNameWithLockedBook, smallBaseOverextended } = jiti("../../src/lib/tcm-formula-provenance.ts");
    const { textbookRowForSyndrome } = jiti("../../src/lib/tcm-textbook-syndromes.ts");
    const locked = base.recommendedFormulaNames;
    const label = content.name.slice(0,-2);
    if (!text(label) || smallBaseOverextended(label,fields,locked)) return null;
    const book = locked.length === 1 ? locked[0].match(/《([^》]{2,80})》/u)?.[1] : undefined;
    const textbookRowId = textbookRowForSyndrome(base.tcmDiseaseName,base.primarySyndrome)?.id;
    const original = candidateIsOriginalFormula(formulaNameWithLockedBook(label,locked),
      fields.map(name => ({name})), {textbookRowId, ...(book ? {book} : {})});
    return original === true ? {digest, label, kind:"original"} : null;
  }
  if (stage === "m04_repair") return replayPrescription(content,normalized,fields);
  if (stage === "ordinary_collection" || stage === "red_flag_boundary") {
    // 不接收呈现稿和自报的风险、完整度或既往结论。用本例原输入在空的管理栏上重跑原标注。
    if (!object(base) || !object(base.patient) || !Array.isArray(base.conversation) ||
        typeof base.chiefComplaint !== "string" || !base.chiefComplaint.trim() ||
        ["clinicalFacts","safetyGate","diagnoseReasoning","prescribeReasoning","emergencyClearance","prescriptionPermission"]
          .some(key => base[key] != null)) return null;
    const {normalizeCaseStateInput} = jiti("../../src/lib/diagnosis-types.ts");
    const {withSafetyGate} = jiti("../../src/lib/diagnosis-safety.ts");
    const {applyM03DecisionSpecificityPolicy} = jiti("../../src/lib/diagnosis-visible-summary.ts");
    const input = normalizeCaseStateInput(base);
    if (!input) return null;
    const state = withSafetyGate(input);
    if (stage === "red_flag_boundary") {
      // 仅从原输入重建。没有重现风险的记录不能凭输出头或回执登记为模板。
      if (state.safetyGate?.status !== "red_flag" || !state.safetyGate.redFlags?.length) return null;
      const { derivePrescriptionPermission, priorityEvaluationFollowupTarget } = jiti("../../src/lib/diagnosis-safety.ts");
      const { clinicalWordingForSyntheticPhrases, followupWhenPriorityEvaluation } = jiti("../../src/lib/delivered-surface.ts");
      const permission = derivePrescriptionPermission(state);
      if (permission.formalAdoption !== "blocked") return null;
      const begin = "<!-- DIAGNOSIS_JSON_START -->", stop = "<!-- DIAGNOSIS_JSON_END -->";
      const draft = {stage:"diagnose", overview:{primarySyndromeResolution:"resolved"},
        pathogenesis:{uncertainties:[]}, management:{mustCollect:[]}};
      const bounded = applyM03DecisionSpecificityPolicy(begin + JSON.stringify(draft) + stop, state);
      const shown = JSON.parse(bounded.split(begin)[1].split(stop)[0]);
      const { pathogenesis: { uncertainties }, management: { mustCollect, redFlagLoop, followupSafetyNet } } = shown;
      if (shown.overview.primarySyndromeResolution !== "bounded" || uncertainties.length !== 1 || mustCollect.length !== 1) return null;
      const {item, reason, affects} = uncertainties[0];
      const target = priorityEvaluationFollowupTarget(state);
      const { RED_FLAG_SAFETY_NET } = jiti("../../src/lib/diagnosis-visible-summary.ts");
      const followup = target?.pathway === "red_flag_clearance" && followupSafetyNet === RED_FLAG_SAFETY_NET
        ? followupWhenPriorityEvaluation(followupSafetyNet, target) : undefined;
      const render = clinicalWordingForSyntheticPhrases;
      return { digest:sha(JSON.stringify(base)), flags:sha(JSON.stringify(state.safetyGate.redFlags)),
        gate:state.safetyGate.status, mode:permission.candidateMode, formalAdoption:permission.formalAdoption,
        row:{item, reason:render(reason), affects:render(affects)}, required:render(mustCollect[0]),
        loop:render(redFlagLoop), ...(followup ? {followup} : {}) };
    }
    if (!["needs_information","ready"].includes(state.safetyGate?.status) || state.safetyGate.redFlags?.length) return null;
    const marker = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
    const minimal = {stage:"diagnose", overview:{primarySyndromeResolution:"resolved"}, management:{mustCollect:[]}};
    const text = applyM03DecisionSpecificityPolicy(marker + JSON.stringify(minimal) + end, state);
    const output = JSON.parse(text.split(marker)[1].split(end)[0]);
    if (output.overview.primarySyndromeResolution !== "bounded" || output.management.mustCollect.length !== 1) return null;
    return { digest:sha(JSON.stringify(base)), gate:state.safetyGate.status, notice:output.management.mustCollect[0] };
  }
  if (stage === "precaution_evidence") {
    // 重新从实际输入计算适用性。既不读取已写出的注意事项，也不信任记录中自带的闸门和事实。
    if (!object(base) || !object(base.patient) || !Array.isArray(base.conversation) ||
        typeof base.chiefComplaint !== "string" || !base.chiefComplaint.trim() ||
        ["clinicalFacts","safetyGate","diagnoseReasoning","prescribeReasoning","emergencyClearance","prescriptionPermission"]
          .some(key => base[key] != null) ||
        !object(content) || !object(content.overview) || !object(content.therapy) ||
        !Array.isArray(fields) || fields.length < 1 || fields.length > 80 ||
        !fields.every(name => typeof name === "string" && name && name.trim() === name) ||
        new Set(fields).size !== fields.length) return null;
    const {normalizeCaseStateInput} = jiti("../../src/lib/diagnosis-types.ts");
    const {withSafetyGate,derivePrescriptionPermission} = jiti("../../src/lib/diagnosis-safety.ts");
    const {requiredPrecautionsForCase} = jiti("../../src/lib/required-precautions.server.ts");
    const {chpPregnancyLabel} = jiti("../../src/lib/conception-herb-policy.ts");
    const input = normalizeCaseStateInput(base);
    if (!input) return null;
    const state = withSafetyGate(input);
    const mode = derivePrescriptionPermission(state).candidateMode;
    const required = requiredPrecautionsForCase(state, content);
    const diet = required.find(item => item.kind === "administration_and_diet");
    return {
      digest:sha(JSON.stringify([base,content,fields])), mode, gate:state.safetyGate.status,
      administration: diet?.administration === true, alcohol:diet?.alcohol === true,
      unknown:required.some(item => item.kind === "reproductive_status_unknown"),
      labels:fields.map(name => {
        const label = chpPregnancyLabel(name);
        return label ? [label.name,label.level] : null;
      }),
    };
  }
  if (stage === "axis_source") {
    // 用当时采用稿的原始引文和当时的输入重算。屏蔽调用方写入的闸门和语义事实。
    if (!object(base) || !object(base.patient) || typeof base.chiefComplaint !== "string" || !base.chiefComplaint.trim() ||
        !Array.isArray(base.conversation) || !object(content) ||
        ["clinicalFacts","safetyGate","diagnoseReasoning","prescribeReasoning","emergencyClearance","prescriptionPermission"]
          .some(key => base[key] != null) ||
        content.resolution !== "resolved" || !Array.isArray(fields) || fields.length !== 1 ||
        !["locationDifferentiation","natureDifferentiation"].includes(fields[0])) return null;
    const { normalizeCaseStateInput } = jiti("../../src/lib/diagnosis-types.ts");
    const { clinicalGroundingText } = jiti("../../src/lib/diagnosis-safety.ts");
    const { axisSourceNotice } = jiti("../../src/lib/diagnosis-visible-summary.ts");
    const state = normalizeCaseStateInput(base);
    if (!state) return null;
    const notice = axisSourceNotice(fields[0], content, clinicalGroundingText(state));
    if (!notice) return null;
    const proof = {notice,digest:sha(JSON.stringify([base,fields[0],content]))};
    // 首稿不要求模型写 evidence。只在原稿无此键时复跑签名前的补全，对比其余每一个字段。
    // 原稿已有该键（包括 null）就不能以默认值解释交付差异。
    if (Object.hasOwn(content,"evidence")) return proof;
    const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
    const original = JSON.stringify({stage:"diagnose",pathogenesis:{[fields[0]]:content}});
    if (original.includes(start) || original.includes(end)) return null;
    const {applyServerOwnedM03Fields} = jiti("../../src/lib/m03-server-owned-fields.ts");
    const prepared = applyServerOwnedM03Fields(start+original+end);
    if (!prepared.startsWith(start) || !prepared.endsWith(end)) return null;
    const derived = JSON.parse(prepared.slice(start.length,-end.length))?.pathogenesis?.[fields[0]];
    if (!object(derived) || !object(derived.evidence)) return null;
    const {evidence,...rest} = derived;
    if (JSON.stringify(rest) !== JSON.stringify(content)) return null;
    return {...proof,defaultEvidence:evidence};
  }
  if (stage === "differential_evidence") {
    // 只从采用的原稿和该次诊断输入计算。禁止把交付正文或已经改写过的临床事实当依据。
    if (!object(base) || !object(content) || !Array.isArray(fields) ||
        typeof base.chiefComplaint !== "string" || !base.chiefComplaint.trim() || !Array.isArray(base.conversation) || base.clinicalFacts) return null;
    const { normalizeCaseStateInput } = jiti("../../src/lib/diagnosis-types.ts");
    const { clinicalGroundingText, recordedFindingReading, sanitizeUngroundedRedFlagNegations } =
      jiti("../../src/lib/diagnosis-safety.ts");
    const { clinicalWordingForSyntheticPhrases } = jiti("../../src/lib/delivered-surface.ts");
    const state = normalizeCaseStateInput(base);
    if (!state) return null;
    const source = clinicalGroundingText(state);
    if (!source.trim()) return null;
    const start = "<!-- DIAGNOSIS_JSON_START -->", end = "<!-- DIAGNOSIS_JSON_END -->";
    const before = JSON.stringify({ ...content, stage:"diagnose" });
    if (before.includes(start) || before.includes(end)) return null;
    const checked = sanitizeUngroundedRedFlagNegations(start+"\n"+before+"\n"+end,state);
    if (!checked.startsWith(start) || !checked.endsWith(end)) return null;
    const clean = JSON.parse(checked.slice(start.length,-end.length));
    return fields.map(({ path, terms }) => {
      if (!Array.isArray(path) || !Array.isArray(terms) || !terms.length ||
          !terms.every(term => typeof term === "string" && term && recordedFindingReading(source,term) === "absent")) return null;
      const value = path.reduce((v,k)=>v?.[k],clean);
      if (typeof value !== "string" || !terms.every(term => value.includes("病历尚未确认"+term+"是否存在"))) return null;
      return createHash("sha256").update(clinicalWordingForSyntheticPhrases(value)).digest("hex");
    });
  }
  if (stage === "recorded_triggers") {
    // 不从模型意见推断病历事实。只认当例主诉、现病史中逐字出现且判据明确肯定的那一项。
    const { recordedFindingReading } = jiti("../../src/lib/diagnosis-safety.ts");
    if (!Array.isArray(base) || !Array.isArray(fields)) return [];
    const facts = base.filter(s => typeof s === "string");
    const source = facts.join("\n");
    return fields.filter(s => typeof s === "string" && s.trim() && facts.some(text => text.includes(s))
      && recordedFindingReading(source, s) === "affirmed");
  }
  if (!content || typeof content !== "string") return null;
  if (finishReason !== undefined && finishReason !== "stop" && finishReason !== "tool_calls") return null;
  if (stage === "diagnose" && westernTransport) {
    if (pipeline !== "v2" || revision) return null;
    return westernInput(content,finishReason,westernTransport);
  }
  if (stage==="scoped") {
    if (!object(base) || !Array.isArray(fields) || !fields.length || !fields.every(f=>typeof f==="string")) return null;
    const parsed = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true});
    if (!parsed.ok || !object(parsed.value)) return null;
    const { mergeScopedPatch } = jiti("../../src/lib/m03-v2-revision.ts");
    const { merged,applied } = mergeScopedPatch(base,parsed.value,fields);
    if (JSON.stringify(applied) !== JSON.stringify(fields)) return null;
    if (westernTransport) {
      if (pipeline !== "v2" || finishReason !== "stop") return null;
      const {checkNonStrictStructuredContent} = jiti("../../src/lib/model-response-format.ts");
      const checked = checkNonStrictStructuredContent("m03_western",JSON.stringify(merged));
      // 按字段并回之后的再次清洗若增删了内容，不能把改变算在定向修订稿上。
      if (checked.violations.length || checked.content !== JSON.stringify(merged)) return null;
    }
    return withPatch ? { merged, patch:parsed.value } : merged;
  }
  let value = stage === "diagnose" ? parseM03TcmHalf(content) : undefined;
  let recovered = false;
  if (!value) {
    const parsed = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true });
    if (parsed.ok) value = parsed.value;
    else if (stage === "prescribe" && !revision) {
      // 主生成的非严格入口有文末闭合恢复，核对稿没有。校验通过后只读原始字段，
      // 不把服务端补齐的默认字段或过滤后的数组算作模型原稿。
      const { checkNonStrictStructuredContent } = jiti("../../src/lib/model-response-format.ts");
      const checked = checkNonStrictStructuredContent("m04_proposal", content);
      if (checked.violations.length) return null;
      const raw = sanitizeAndParseModelJson(content, { allowTrimExtraClosers: true, allowCompleteTruncated: true });
      if (raw.ok) { value = raw.value; recovered = true; }
    }
  }
  if (!object(value)) return null;
  let part = revision ? "revision" : "prescribe";
  if (stage === "diagnose") {
    if (object(value.overview)) part = object(value.westernDiagnosis) ? "combined" : "tcm";
    else {
      part = "western";
      const western = parseM03WesternHalf(content);
      // v2 语法救援须由上面的实测独立西医调用重放，不能借通用 JSON 兜底逃过采纳核对。
      if (pipeline === "v2" && !western.value) return null;
      value = western.value ?? value;
      if (!object(value.westernDiagnosis) && !object(value.management)) return null;
    }
  }
  // 仍把原文送回归因端。这里仅标识需要另验的清洗，不能当作采纳凭据。
  let normalization;
  if (part === "prescribe" && object(value.candidate)) {
    const {checkNonStrictStructuredContent} = jiti("../../src/lib/model-response-format.ts");
    const check = checkNonStrictStructuredContent("m04_proposal",content);
    if (!check.violations.length && check.content !== content) normalization = sha(check.content);
  }
  return { part, value, recovered, normalization, digest: sha(JSON.stringify(value)),
    ...(stage === "diagnose" && !revision && finishReason === "stop" ? {reviewInput: reviewInput(part,value,content,pipeline)} : {}) };
}

// 同一个审计进程可以读取不同管线的结果。初读和补丁重放均按本次测量的版本
// 调用校验器，不继承启动脚本的 v2，也不在旧回执不匹配时切管线重试。
const rows = JSON.parse(readFileSync(0, "utf8")).map(input => {
  if (input.stage !== "prescribe" && input.stage !== "m04_repair" &&
      input.stage !== "m04_duplicate_herbs" && !input.westernTransport &&
      !(input.stage === "diagnose" && input.pipeline)) return parseRow(input);
  const previous = process.env.CDSS_PIPELINE;
  try {
    process.env.CDSS_PIPELINE = input.pipeline === "v2" ? "v2" : "v1";
    return parseRow(input);
  } finally {
    if (previous === undefined) delete process.env.CDSS_PIPELINE;
    else process.env.CDSS_PIPELINE = previous;
  }
});
process.stdout.write(JSON.stringify(rows));
