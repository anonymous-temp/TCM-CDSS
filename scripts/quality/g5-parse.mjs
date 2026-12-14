// 只走本地管道。沿用实际两半解析器对 JSON 提前闭合、字段错层的恢复规则。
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
// 中医半按下发契约截取症状列表后才进入定向修订。回执的摘要属于核对输入。
// 只接受前八项逐项、原序保留的投影。绝不采信自行填入的归一结果或整稿替换。
function reviewInput(part, value, content) {
  const clusters = value?.pathogenesis?.symptomClusters;
  if (part !== "tcm" || !Array.isArray(clusters) || !clusters.some(row => Array.isArray(row?.symptoms) && row.symptoms.length > 8)) return;
  const {checkNonStrictStructuredContent} = jiti("../../src/lib/model-response-format.ts");
  const checked = checkNonStrictStructuredContent("m03_tcm", content);
  if (checked.violations.length || !checked.repairs.length ||
      !checked.repairs.every(r => r === "max_items:/pathogenesis/symptomClusters/N/symptoms")) return;
  const prefix = structuredClone(value);
  for (const row of prefix.pathogenesis.symptomClusters) {
    if (!Array.isArray(row?.symptoms) || !row.symptoms.every(x => typeof x === "string")) return;
    row.symptoms = row.symptoms.slice(0, 8);
  }
  if (JSON.stringify(prefix) !== checked.content) return;
  return { digest:sha(checked.content), value:prefix };
}

function replayPrescription(raw, steps) {
  if (typeof raw !== "string" || !Array.isArray(steps) || !steps.length || steps.length > 2) return null;
  const { m04CandidatePatchBase, spliceM04CandidatePatch, stabilizeM04DoseOnlyRepair } = jiti("../../src/lib/structured-clinical-repair.ts");
  const { checkNonStrictStructuredContent } = jiti("../../src/lib/model-response-format.ts");
  const bases = new Set([raw]);
  if (sha(raw) !== steps[0].base) {
    const checked = checkNonStrictStructuredContent("m04_proposal", raw);
    if (!checked.violations.length) bases.add(checked.content);
    for (const original of [...bases]) {
      const parsed = sanitizeAndParseModelJson(original, { allowTrimExtraClosers: true });
      if (parsed.ok && object(parsed.value) && "referenceCaseUse" in parsed.value) {
        const remaining = { ...parsed.value };
        delete remaining.referenceCaseUse;
        bases.add(JSON.stringify(remaining));
      }
    }
  }
  let current = [...bases].find(text => sha(text) === steps[0].base);
  for (const { response, base, patch, result, doseIndex } of steps) {
    if (!current || sha(current) !== base || typeof response !== "string" || sha(response) !== patch) return null;
    if (doseIndex !== null && (!Number.isSafeInteger(doseIndex) || doseIndex < 0)) return null;
    const proposal = m04CandidatePatchBase(current);
    if (!proposal) return null;
    const candidates = new Set([response]);
    const checked = checkNonStrictStructuredContent("m04_candidate_patch", response);
    if (!checked.violations.length) candidates.add(checked.content);
    const merged = [...candidates].map(text => {
      const spliced = spliceM04CandidatePatch(proposal, text);
      if (!spliced || doseIndex === null) return spliced;
      return stabilizeM04DoseOnlyRepair(current, spliced, "m04_candidate_0_herb_" + doseIndex + "_dose_sanity_ceiling");
    });
    current = merged.find(text => text && sha(text) === result);
  }
  return current ? { digest: sha(current) } : null;
}

const rows = JSON.parse(readFileSync(0, "utf8")).map(({ stage, content, revision, finishReason, base, fields, withPatch }) => {
  if (stage === "m04_repair") return replayPrescription(content, fields);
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
  if (stage==="scoped") {
    if (!object(base) || !Array.isArray(fields) || !fields.length || !fields.every(f=>typeof f==="string")) return null;
    const parsed = sanitizeAndParseModelJson(content,{allowTrimExtraClosers:true});
    if (!parsed.ok || !object(parsed.value)) return null;
    const { mergeScopedPatch } = jiti("../../src/lib/m03-v2-revision.ts");
    const { merged,applied } = mergeScopedPatch(base,parsed.value,fields);
    if (JSON.stringify(applied) !== JSON.stringify(fields)) return null;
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
      value = parseM03WesternHalf(content).value ?? value;
      if (!object(value.westernDiagnosis) && !object(value.management)) return null;
    }
  }
  return { part, value, recovered, digest: sha(JSON.stringify(value)),
    ...(stage === "diagnose" && !revision && finishReason === "stop" ? {reviewInput: reviewInput(part,value,content)} : {}) };
});
process.stdout.write(JSON.stringify(rows));
