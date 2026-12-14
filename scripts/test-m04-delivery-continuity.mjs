import assert from "node:assert/strict";
import { test } from "node:test";
import { channel } from "node:diagnostics_channel";
import { createHash } from "node:crypto";
import { createJiti } from "jiti";

// Entirely synthetic traffic; never read runtime credentials or contact a provider.
Object.assign(process.env, {
  AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "test-only",
  BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  BAILIAN_QWEN_MODEL: "qwen3.7-plus", PRIMARY_PRESCRIBE_MODEL: "qwen3.7-plus",
  PRIMARY_PRESCRIBE_REPAIR_MODEL: "qwen3.8-max",
  // 严格兜底至少要余 65 秒。把两道上限同增 30 秒，沿用各用例原有的剩余时间和修复窗口。
  M04_ORCHESTRATION_DEADLINE_MS: "90000", M04_REPAIR_START_CUTOFF_MS: "50000",
  REASONING_CONTRACT_SIGNING_KEY: "synthetic-signing-key-at-least-32-characters",
});
const jiti = createJiti(import.meta.url, { alias: {
  "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js`,
} });
const { callDiagnosisStream } = await jiti.import("../src/lib/diagnosis-api.ts");
const { ReasoningV2Schema } = await jiti.import("../src/lib/diagnosis-types.ts");
const { canAcceptTransparentFormulaFallback } = await jiti.import("../src/lib/m04-repair-policy.ts");
const { isSafetyClinicalDeliveryAdvisory } = await jiti.import("../src/lib/clinical-delivery-advisory.ts");
const { retainM04DeliveryCheckpoint, bindM04DeliveryAttestation, preferM04DeliveryCheckpoint, renderM04DeliveryCheckpoint,
  m04DeliveryCheckpointIsClean, m04DeliveryCheckpointSafetyFindingCount, m04DeliveryCheckpointFeedbackCodes } = await jiti.import("../src/lib/m04-delivery-checkpoint.ts");
const { compileM04Proposal } = await jiti.import("../src/lib/m04-proposal-compiler.ts");
const { clinicalReviewNotPerformedAttestation, clinicalReviewPayloadHash, hasBoundClinicalReviewAttestation } = await jiti.import("../src/lib/clinical-review-binding.ts");
const { applyPrescribeContractSignature } = await jiti.import("../src/lib/reasoning-contract-signature.ts");
const { isNonDosePrescriptionText } = await jiti.import("../src/lib/diagnosis-safety.ts");
const { parseReasoningV2 } = await jiti.import("../src/lib/diagnosis-parse.ts");
const prior = ReasoningV2Schema.parse({
  schemaVersion: "tcm-cdss-reasoning-v2", stage: "diagnose",
  overview: { primarySyndrome: "脾胃虚弱证", overallPathogenesis: "脾胃虚弱，运化无力", recommendedFormulaNames: [], formulaSelectionMode: "self_devised" },
  pathogenesis: { chain: [
    { nodeId: "P1", patientFact: "食少倦怠", syndromeEvidence: "食少倦怠", pathogenesis: "脾胃虚弱，运化无力", therapyDirection: "健脾益气" },
    { nodeId: "P2", patientFact: "大便溏薄", syndromeEvidence: "大便溏薄", pathogenesis: "脾虚湿盛", therapyDirection: "健脾化湿" },
  ] },
  therapy: { overallPrinciple: "虚则补之", overallMethod: "健脾益气，化湿和中", subTherapies: [{ therapy: "健脾益气", targetPathogenesis: "脾胃虚弱", priority: "主要" }] },
  formula: { candidates: [], patentAndWestern: [], modifications: [] },
});
const proposal = {
  candidate: { name: "本例辨证组方", applicable: "食少倦怠与便溏并见。", notApplicable: "便溏加重或出现腹痛时评估。",
    herbs: [
      { name: "党参", dose: "12g", role: "君", targetKind: "pathogenesis_node", targetRef: "P1", structureRole: null, function: "补脾益气，改善食少倦怠" },
      { name: "白术", dose: "10g", role: "臣", targetKind: "pathogenesis_node", targetRef: "P2", structureRole: null, function: "健脾燥湿，兼顾便溏" },
      { name: "茯苓", dose: "12g", role: "佐", targetKind: "pathogenesis_node", targetRef: "P2", structureRole: null, function: "健脾渗湿" },
      { name: "炙甘草", dose: "6g", role: "使", targetKind: "formula_structure", targetRef: "FORMULA_STRUCTURE", structureRole: "harmonize", function: "补脾和胃" },
    ].map((herb) => ({ ...herb, processing: null, isToxic: false, decoctionRequirement: null })),
    formulaAnalysis: "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏，炙甘草补脾和胃。",
    decoction: { doseCount: "5剂", dosesPerDay: 1, administrationTimesPerDay: 2, method: "每日一剂，煎服", followUpNode: "5日复诊" },
  }, patentAndWestern: [], modifications: [],
  nonPharma: { diet: "早餐可用山药小米粥，少量多餐。", lifestyle: "规律作息。", emotion: "调畅情志。", precautions: ["观察食欲与便溏变化。"], tcmTreatments: [] },
};
const encoder = new TextEncoder();
const sse = (value) => new Response(new ReadableStream({ start(controller) {
  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
  controller.close();
} }), { headers: { "content-type": "text/event-stream" } });
// 修复轮的缺省回复：一个不是最小提案的对象（模型复核环节已于 2026-09-16 删除，非流式请求只剩修复轮）。
const notAProposal = { status: "accepted", issueCode: "none" };
const completion = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: "stop" }] });
const signatureContext = { contractVersion: "tcm-cdss-m04-signature-v3", caseId: "synthetic", encounterId: "synthetic",
  clinicalInputHash: `sha256:${"a".repeat(64)}`, diagnoseContractHash: `sha256:${"b".repeat(64)}` };
const adoptionChannel = channel("cdss.audit.model-adoption");
const digestOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function runWire({ first = proposal, repairReply = notAProposal, remainingMs = 2000, abortAfterFirst = false,
  priorReasoning = prior, respond, outputTransform } = {}) {
  const sources = [];
  const receipts = [];
  const onAdoption = (entry) => {
    if (entry.part === "prescribe") {
      sources.push(entry.digest);
      receipts.push(entry);
    }
  };
  adoptionChannel.subscribe(onAdoption);
  const originalFetch = globalThis.fetch;
  const originalInfo = console.info;
  const abort = new AbortController();
  const requests = [];
  const telemetry = [];
  let lateResolve;
  try {
    console.info = (label, event) => {
      if (label === "[tcm-cdss:telemetry] stage_result") telemetry.push(event);
      originalInfo(label, event);
    };
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        if (abortAfterFirst) queueMicrotask(() => abort.abort());
        return sse(first);
      }
      assert.ok(requests.length < 9, "automatic calls must remain bounded");
      const next = respond ? respond(requests.length, body) : repairReply;
      if (next === "stall") return new Promise((resolve) => { lateResolve = () => resolve(completion(notAProposal)); });
      if (next instanceof Response) return next;
      return completion(next);
    };
    const response = await callDiagnosisStream("synthetic continuity fixture", "deepseek", undefined, "markdown", {
      structuredStage: "prescribe", structuredPriorReasoning: priorReasoning,
      structuredClinicalContext: "成人；食少倦怠；大便溏薄", requestSignal: abort.signal,
      structuredOrchestrationStartedAt: Date.now() - Number(process.env.M04_ORCHESTRATION_DEADLINE_MS) + remainingMs,
      truncateFallback: "GENERIC_KB_FALLBACK", deadlineFallback: "GENERIC_DEADLINE_FALLBACK",
      prescribeSignatureContext: signatureContext,
      outputTransform,
    });
    const wire = await response.text();
    const frames = wire.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const finals = frames.filter((frame) => frame.content?.startsWith("<<<CDSS_STREAM_FINAL>>>"));
    lateResolve?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { frames, finals, requests, sources, receipts, telemetry: telemetry.at(-1), content: finals.at(-1)?.content || "" };
  } finally { adoptionChannel.unsubscribe(onAdoption); lateResolve?.(); abort.abort(); globalThis.fetch = originalFetch; console.info = originalInfo; }
}
function assertNonDose(content) {
  assert.ok(isNonDosePrescriptionText(content), "client must recognize and retain the non-dose result");
  assert.doesNotMatch(content, /DIAGNOSIS_JSON_START|contractSignature|12g|10g|6g|5剂|GENERIC_|重新生成|请重试/);
}
function withDietQualityFinding(content) {
  const start = content.indexOf("<!-- DIAGNOSIS_JSON_START -->");
  const end = content.indexOf("<!-- DIAGNOSIS_JSON_END -->");
  if (start < 0 || end < 0) return content;
  const reasoning = JSON.parse(content.slice(start + "<!-- DIAGNOSIS_JSON_START -->".length, end));
  reasoning.nonPharma.diet = "清淡饮食";
  return `${content.slice(0, start)}${wrap(reasoning)}`;
}

test("explicit zero quality budget qualifies the same safe candidate for identity declassification", () => {
  const input = { completedRepairAttempts: 0, qualityRepairExhaustedForCandidate: true,
    strictFormulaIssue: "formula_reference_declassified", requestAborted: false };
  assert.equal(canAcceptTransparentFormulaFallback(input), true);
  assert.equal(canAcceptTransparentFormulaFallback({ ...input, therapyIssue: "herb_0_dose" }), false);
  assert.equal(canAcceptTransparentFormulaFallback({ ...input, requestAborted: true }), false);
});

test("no valid M04 retains trusted M03 facts and explicitly reports no individualized candidate", async () => {
  const result = await runWire({ first: { candidate: { herbs: [] } } });
  assert.match(result.content, /脾胃虚弱证/);
  assert.match(result.content, /食少倦怠/);
  assert.match(result.content, /健脾益气/);
  assert.match(result.content, /尚未.*个体化|未.*个体化/);
  assert.ok(isNonDosePrescriptionText(result.content));
  assert.doesNotMatch(result.content, /党参|GENERIC_|DIAGNOSIS_JSON_START|重新生成|请重试/);
});

test("client cancellation never sends a recovered candidate", async () => {
  const startedAt = Date.now();
  const result = await runWire({ abortAfterFirst: true, remainingMs: 2000 });
  assert.equal(result.finals.length, 0);
  assert.equal(result.requests.length, 1);
  assert.ok(Date.now() - startedAt < 1000, "client cancellation must close promptly");
});

test("zero quality budget plus classic identity drift delivers on the first request", async () => {
  const locked = structuredClone(prior);
  locked.overview.recommendedFormulaNames = ["六君子汤"];
  locked.overview.formulaSelectionMode = "single";
  const first = structuredClone(proposal);
  first.candidate.name = "六君子汤";
  first.nonPharma.diet = "清淡饮食";
  const result = await runWire({ first, priorReasoning: locked, outputTransform: withDietQualityFinding });
  assert.equal(result.requests.length, 1, "identity declassification is deterministic: one generation draw and no reviewer (removed 2026-09-16)");
  assert.match(result.content, /党参/);
  assert.match(result.content, /contractSignature/);
  const reasoning = JSON.parse(result.content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
  assert.equal(reasoning.formula.candidates[0].identityDeclassified, true);
  assert.ok(hasBoundClinicalReviewAttestation(reasoning));
});

test("first T2 cannot mask a later T1: automatic repair retains its bounded opportunity", async () => {
  const first = structuredClone(proposal);
  first.nonPharma.diet = "清淡饮食";
  first.candidate.herbs[0].dose = "501g";
  const result = await runWire({ first, remainingMs: 50000, respond: (number) => number === 2 ? proposal : notAProposal,
    outputTransform: withDietQualityFinding });
  assert.equal(result.requests.length, 2, "must repair the actual unsafe dose: one generation draw plus one repair draw, no reviewer (removed 2026-09-16)");
  assert.match(JSON.stringify(result.requests[1].messages), /dose|剂量/);
  assert.match(result.content, /contractSignature/);
  assert.doesNotMatch(result.content, /501g/);
});

test("a T1 dose defect that repair cannot fix is salvaged: that herb is removed, a 臣 becomes 君, the prescription keeps its dose (round 57)", async () => {
  // 第五十七轮开方保底（m04-salvage.ts）：修复轮修不好的单味不合格，不再整页退成不给剂量——去掉这一味（唯一君药时臣药接任）、写明，
  // 其余药味照常给剂量。只删不加；处理不了的（删后不足 3 味、没有臣药可接任）才照旧退成非剂量页（下一个测试）。
  const unsafe = structuredClone(proposal);
  unsafe.candidate.herbs[0].dose = "501g";
  for (const repairReply of [unsafe, notAProposal]) {
    const result = await runWire({ first: unsafe, remainingMs: 50000, repairReply });
    assert.match(result.content, /contractSignature/, "保底后照常签名交付剂量页");
    assert.doesNotMatch(result.content, /501g/, "被驳回的剂量绝不显示");
    const reasoning = JSON.parse(result.content.split("<!-- DIAGNOSIS_JSON_START -->")[1].split("<!-- DIAGNOSIS_JSON_END -->")[0]);
    const herbs = reasoning.formula.candidates[0].herbs;
    assert.ok(!herbs.some((herb) => herb.name === "党参"));
    assert.equal(herbs.find((herb) => /白术$/u.test(herb.name)).role, "君", "白术接任君药（便溏时按炮制规则写作土炒白术）");
    assert.match(reasoning.formula.candidates[0].notApplicable, /按本例情况已去除：党参（[^）]+）[，,]白术改作君药/u);
  }
});

test("a T1 contract rejection that repair and salvage cannot fix still delivers the candidate as non-dose with findings (production 10/8–10/9: 3 blank pages)", async () => {
  // 线上 10/8 14:54、10/9 10:03、10:32：首轮候选触发 T1（温阳药无依据 / 麻黄配自汗禁忌），
  // 修复一轮仍未消除，交付连续性没有任何检查点可给，医生拿到「尚未形成个体化候选」空页。
  // 主循环的合同语义驳回此前不保留候选（只有终审投影抛错的那一路保留，owner 2026-09-13）。
  // 第五十七轮起单味不合格先保底（上一个测试）；这里只剩三味药，去掉一味就不足 3 味，保底不处理，照旧非剂量页。
  const unsafe = structuredClone(proposal);
  unsafe.candidate.herbs[0].dose = "501g";
  unsafe.candidate.herbs = unsafe.candidate.herbs.slice(0, 3);
  unsafe.candidate.formulaAnalysis = "党参补脾益气以改善食少倦怠，白术燥湿、茯苓渗湿兼顾便溏。";
  for (const repairReply of [unsafe, notAProposal]) {
    const result = await runWire({ first: unsafe, remainingMs: 50000, repairReply });
    assert.match(result.content, /党参/, "候选药味照常交付");
    assert.deepEqual(result.sources, [], "未签名的非剂量页不得冒充主稿已下发");
    assert.match(result.content, /白术/);
    assertNonDose(result.content.replace(/<<<CDSS_STREAM_FINAL>>>/, ""));
    assert.doesNotMatch(result.content, /501g/, "被驳回的剂量绝不显示");
    assert.doesNotMatch(result.content, /尚未.*个体化|未.*个体化/, "不得退回空页");
    assert.match(result.telemetry?.reasonCode || "", /preserved_non_dose_candidate/);
    assert.match(result.content, /仍有未解决的问题（见「处方补充提示」），因此不给出剂量/, "如实写明为什么没有剂量页");
  }
});

test("a candidate-scoped defect repairs only candidate; every other proposal section stays byte-identical", async () => {
  // 2026-09-20 owner 裁定：修复轮只重写处方主体。此前每轮都让 max 模型把整份提案重写一遍（线上 p50 约 28s），
  // 哪怕问题只是一味药超量；中成药/西药、加减、非药物调护与药味缺陷无关，重写它们只多花时间还可能改坏。
  const first = structuredClone(proposal);
  first.candidate.herbs[0].dose = "501g";
  first.nonPharma.diet = "早餐可用山药小米粥，午餐加一份清蒸鱼，少量多餐。";
  const result = await runWire({ first, remainingMs: 50000, respond: (number) => number === 2
    ? { candidate: proposal.candidate, nonPharma: { ...proposal.nonPharma, diet: "越权改写标记XQZ：每日饮用冰镇饮料。" } }
    : notAProposal });
  assert.equal(result.requests.length, 2, "one generation draw plus one repair draw");
  const repairRequest = result.requests[1];
  assert.equal(repairRequest.response_format?.json_schema?.name, "m04_candidate_patch", "the repair asks the provider for candidate only");
  assert.deepEqual(Object.keys(repairRequest.response_format.json_schema.schema.properties), ["candidate"]);
  const repairPrompt = JSON.stringify(repairRequest.messages);
  assert.match(repairPrompt, /待修复 candidate/);
  assert.doesNotMatch(repairPrompt, /待修复JSON/, "the whole proposal is not re-sent for regeneration");
  assert.match(result.content, /contractSignature/);
  assert.doesNotMatch(result.content, /501g/);
  assert.match(result.content, /午餐加一份清蒸鱼/, "the untouched nonPharma section is preserved verbatim from the first proposal");
  assert.doesNotMatch(result.content, /越权改写标记XQZ/, "provider output outside candidate is ignored");
  const patch = { candidate: proposal.candidate, nonPharma: { ...proposal.nonPharma, diet: "越权改写标记XQZ：每日饮用冰镇饮料。" } };
  const final = digestOf({ ...first, candidate: proposal.candidate });
  assert.equal(result.receipts.length, 1);
  const receipt = result.receipts[0];
  assert.equal(receipt.digest, final);
  assert.equal(receipt.source.initial, digestOf(first));
  assert.equal(receipt.source.steps.length, 1);
  const [step] = receipt.source.steps;
  assert.equal(step.patch, digestOf(patch));
  assert.equal(step.result, final);
  assert.ok(step.doseIndex === 0 || step.doseIndex === null);
  assert.doesNotMatch(JSON.stringify(receipt), /[\u4e00-\u9fff]/);
});

test("a structurally broken first draw still regenerates the whole proposal", async () => {
  const result = await runWire({ first: "not a proposal", remainingMs: 50000, respond: (number) => number === 2 ? proposal : notAProposal });
  assert.ok(result.requests.length >= 2, "the broken draw is repaired");
  assert.equal(result.requests[1].response_format?.json_schema?.name, "m04_proposal", "non-candidate failures keep full regeneration");
});

const { projectDeliveredReasoning } = await jiti.import("../src/lib/delivered-surface.ts");
const wrap = (reasoning) => `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(reasoning)}\n<!-- DIAGNOSIS_JSON_END -->`;
function checkpointInput() {
  // R1064：签名夹具必须使用终稿投影，不能拿旧自由方义的哈希给终稿背书。
  const reasoning = projectDeliveredReasoning(compileM04Proposal(proposal, prior), { recordText: "食少倦怠；大便溏薄" });
  return { reasoning, content: wrap(reasoning), priorReasoning: prior, clinicalContext: "食少倦怠；大便溏薄" };
}
test("M04 canonicalizes modification fields before the gate and rejects any later mutation", async () => {
  const { createFinalDeliveryBarrier, prepareFinalDeliveryContent, splitDeliveryContent } = await jiti.import("../src/lib/delivery-final-content.server.ts");
  const { deliveryGatePolicy } = await jiti.import("../src/lib/delivery-gate-policy.ts");
  const read = text => splitDeliveryContent(text, "prescribe").candidate.structured.formula.modifications[0];
  for (const fields of [{ action:"加", herbName:"白 芍" }, { action:"加入白芍" }, { action:"加", herbName:"白芍（炒）" }]) {
    const c = checkpointInput();
    c.reasoning.formula.modifications = [{ ...fields, trigger:"合成测试", targetPathogenesis:"P1", doseOrHandling:null, reason:"仅测试格式", riskNote:null }];
    const original = wrap(c.reasoning);
    const canonical = read(applyPrescribeContractSignature(original, signatureContext));
    assert.notDeepEqual(read(original), canonical);
    const options = {
      stage:"prescribe", caseState:{}, signal:new AbortController().signal,
      policy:deliveryGatePolicy({ CDSS_DELIVERY_GATES:"true", CDSS_REWRITE_INTEGRITY:"false", CDSS_FINAL_PATIENT_FACTS:"false", CDSS_DELIVERY_INVARIANTS:"false" }),
      deadline:()=>Date.now()+5000, prepare:prepareFinalDeliveryContent, render:x=>x,
      accept:content=>{ assert.deepEqual(read(content), canonical); return true; },
      sign:content=>applyPrescribeContractSignature(content, signatureContext),
      fallback:()=>"limited",
    };
    const barrier = createFinalDeliveryBarrier(options);
    const signed = await barrier.run(original);
    assert.deepEqual(read(signed), canonical);
    assert.equal(await barrier.run(signed), signed);
    const altered = createFinalDeliveryBarrier({ ...options, sign:content=>options.sign(content).replace('"herbName": "白芍', '"herbName": "其他药') });
    await assert.rejects(altered.run(original), /delivery_changed_after_gate/);
    Object.assign(c.reasoning.formula.modifications[0], {action:"加茯苓", herbName:"白芍"});
    assert.throws(()=>prepareFinalDeliveryContent(wrap(c.reasoning)), /invalid M04 modification/);
  }
});
test("checkpoint owns immutable validated bytes and rejects malformed, unsafe and mismatched replacements", () => {
  const input = checkpointInput();
  const checkpoint = retainM04DeliveryCheckpoint(undefined, input);
  assert.ok(checkpoint);
  input.reasoning.formula.candidates[0].herbs[0].name = "不应覆盖";
  assert.equal(checkpoint.reasoning.formula.candidates[0].herbs[0].name, "党参");
  assert.throws(() => { checkpoint.reasoning.formula.candidates[0].herbs.length = 0; }, TypeError);
  for (const change of [
    (value) => { value.reasoning.formula.candidates = []; },
    (value) => { value.reasoning.formula.candidates[0].herbs[0].dose = "501g"; },
    (value) => { value.content = "incomplete"; },
  ]) {
    const bad = checkpointInput(); change(bad);
    assert.equal(retainM04DeliveryCheckpoint(checkpoint, bad), checkpoint);
  }
});
// ── 「保留任何合法候选」：合同不过不再等于 0 味（owner 决策 2026-09-13）──────────────
// 2026-09-11 只读归因第四类 13 例：流中已有 7–11 味药、finishReason=stop、未触及总时限，
// 最终一味药都没留下，医生拿到「本次尚未形成通过校验的个体化方药候选」。
// 现在：候选照常保留 + 问题条目随结果交付 + 永不签名 + 择优时排在干净候选之后。
function unsafeCheckpointInput(mutate) {
  const unsafe = structuredClone(proposal);
  mutate(unsafe);
  const reasoning = compileM04Proposal(unsafe, prior);
  return { reasoning, content: wrap(reasoning), priorReasoning: prior, clinicalContext: "食少倦怠；大便溏薄" };
}
test("a candidate that fails a deterministic contract is retained with findings, never signed", () => {
  for (const [label, mutate, expectCode] of [
    ["药典剂量越界", (value) => { value.candidate.herbs[0].dose = "500g"; }, /dose/],
    ["十八反", (value) => {
      value.candidate.herbs.push({ name: "海藻", dose: "10g", role: "佐", targetKind: "pathogenesis_node",
        targetRef: "P2", structureRole: null, function: "消痰软坚", processing: null, isToxic: false, decoctionRequirement: null });
    }, /incompatib/],
  ]) {
    const input = unsafeCheckpointInput(mutate);
    const checkpoint = retainM04DeliveryCheckpoint(undefined, input);
    assert.ok(checkpoint, `${label}: 候选必须被保留`);
    assert.equal(m04DeliveryCheckpointIsClean(checkpoint), false, `${label}: 必须标记为未通过合同`);
    assert.ok((checkpoint.contractIssues || []).length > 0, `${label}: 合同码必须落账`);
    assert.ok(m04DeliveryCheckpointFeedbackCodes(checkpoint).some((code) => expectCode.test(code)),
      `${label}: 回喂码必须包含真实问题`);
    assert.ok(m04DeliveryCheckpointSafetyFindingCount(checkpoint) > 0, `${label}: T1 计数必须非零`);
    const rendered = renderM04DeliveryCheckpoint(checkpoint, prior, "contract_rejected");
    assert.match(rendered, /党参/, `${label}: 药味必须对医生可见`);
    assert.match(rendered, /## 处方补充提示/, `${label}: 问题提示必须随结果交付`);
    assert.match(rendered, /有需要医生核对之处/, `${label}: 不得冒充已核对无误`);
    assert.doesNotMatch(rendered, /确定性校验|候选方|自动修复|本次已生成候选/, `${label}: 这一页写给医生，不说系统自己的流程`);
    // 2026-10-19 第四轮：这一页不给用量，提示里的「当前药量…；历史参考…」数字段不列（剂量掩码后只剩残句，H 集 19771）。
    assert.doesNotMatch(rendered, /当前药量|历史参考/, `${label}: 不给剂量页不列剂量数字段`);
    assertNonDose(rendered);
    // 签名/attestation 通道对脏候选必须关闭——保留内容不等于「已通过校验」。
    const attestation = clinicalReviewNotPerformedAttestation(input.reasoning);
    const signed = applyPrescribeContractSignature(wrap({ ...input.reasoning, clinicalReview: attestation }), signatureContext);
    const bound = bindM04DeliveryAttestation(checkpoint, input.reasoning, attestation, signed);
    assert.equal(bound.signedContent, undefined, `${label}: 脏候选不得携带签名字节`);
    assert.equal(bound.attestation, undefined, `${label}: 脏候选不得绑定 attestation`);
    assertNonDose(renderM04DeliveryCheckpoint(bound, prior, "contract_rejected"));
    // 择优：干净候选永远胜过脏候选，与到达顺序无关。
    const clean = retainM04DeliveryCheckpoint(undefined, checkpointInput());
    assert.equal(preferM04DeliveryCheckpoint(clean, checkpoint), clean, `${label}: 脏候选不得顶掉干净候选`);
    assert.equal(preferM04DeliveryCheckpoint(checkpoint, clean), clean, `${label}: 干净候选后到也应胜出`);
  }
});
test("a route projection that rewrites the payload still retains the candidate", () => {
  // 2026-09-14 上线后首次实测（caseRef 223e2dd8b3d1）：候选已被路由终审投影改写
  //（确定性补写药味 function / 恢复受治理方名 / 归一化回写 sentinel），而调用方传进来的
  // reasoning 是投影**前**那份；旧的哈希一致性守卫直接 return previous，候选被静默丢弃，
  // 终审复核一翻成 repair 就落到 contract_rejected_no_valid_candidate、0 味。
  const input = checkpointInput();
  const projected = structuredClone(input.reasoning);
  projected.formula.candidates[0].herbs[0].function = "补脾益气（服务端补写）";
  // 正文按路由终审的真实形态重建：横幅 + 提示 + 重排版 sentinel。
  const content = `⚠️ 安全警示\n\n## 信息完整性边界\n提示\n\n<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(projected, null, 2)}\n<!-- DIAGNOSIS_JSON_END -->`;
  const checkpoint = retainM04DeliveryCheckpoint(undefined, { ...input, content });
  assert.ok(checkpoint, "投影改写载荷不得导致候选被丢弃");
  // content 与 reasoning 必须仍然同源——取的是 sentinel 那一份，不是调用方那份。
  // R1064：sentinel 是输入事实来源，功效仍须重新按原文定稿。
  assert.equal(checkpoint.payloadHash, clinicalReviewPayloadHash(projectDeliveredReasoning(projected, { recordText: input.clinicalContext })));
  // R47 F2：按健脾益气用途选原文，不再整串照列养血生津。
  // 第六十轮：方义写了这味药的用途时按方义选，意思重叠的两条原文小句（「健脾益肺」「补脾益肺」）只留一条。
  assert.equal(checkpoint.reasoning.formula.candidates[0].herbs[0].function, "补脾益肺");
  assert.match(renderM04DeliveryCheckpoint(checkpoint, prior, "contract_rejected"), /党参/);
  // 边界不放宽：sentinel 本身不是合法 prescribe 载荷时仍然丢弃。
  for (const bad of [
    `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe" })}\n<!-- DIAGNOSIS_JSON_END -->`,
    `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify({ ...projected, stage: "diagnose" })}\n<!-- DIAGNOSIS_JSON_END -->`,
    "<!-- DIAGNOSIS_JSON_START -->\n{not json\n<!-- DIAGNOSIS_JSON_END -->",
    "完全没有 sentinel 的正文",
  ]) {
    assert.equal(retainM04DeliveryCheckpoint(undefined, { ...input, content: bad }), undefined, "非法 sentinel 仍然丢弃");
  }
});
test("delivery ranking: signed > clean > fewer T1 > fewer soft findings", () => {
  // 择优排序的**优先级**必须逐级钉住。preferM04DeliveryCheckpoint 只读
  // payloadHash / signedContent / contractIssues / findings，所以这里直接构造
  // 最小快照，把每一级单独隔离出来——用真实候选构造反而会让多级同时相等，测不出顺序。
  // （原「复核状态」一级随模型复核环节删除：状态恒为 unavailable，与「已签名」一级重合。）
  let seq = 0;
  const T1 = { code: "candidate_0_high_risk_pair_incompatibility", candidateIndex: 0, message: "m", suggestedAction: "a" };
  const T2 = { code: "candidate_0_herb_0_dose_reference_deviation", candidateIndex: 0, message: "m", suggestedAction: "a" };
  assert.equal(isSafetyClinicalDeliveryAdvisory(T1), true, "前提：T1 判据认得配伍禁忌");
  assert.equal(isSafetyClinicalDeliveryAdvisory(T2), false, "前提：剂量参考偏离是软性项");
  const mk = (over = {}) => ({ content: "c", reasoning: {}, payloadHash: `h${seq += 1}`, ...over });
  const beats = (winner, loser, why) => {
    assert.equal(preferM04DeliveryCheckpoint(winner, loser), winner, `${why}（先到）`);
    assert.equal(preferM04DeliveryCheckpoint(loser, winner), winner, `${why}（后到）`);
  };
  // ① 已签名优先于「问题更少但没签名」——否则医生会从剂量页掉回非剂量页。
  beats(mk({ signedContent: "signed", findings: [T2, T2] }),
        mk({ findings: [] }), "已签名剂量页不得被未签名候选挤掉");
  // ② 合同干净优先于带合同码。
  beats(mk({ findings: [] }),
        mk({ contractIssues: ["candidate_0_high_risk_pair_incompatibility"], findings: [T1] }),
        "干净候选优先于带合同码候选");
  // ③ 同为带合同码时，T1 少者优先。
  beats(mk({ contractIssues: ["a"], findings: [T1] }),
        mk({ contractIssues: ["a", "b"], findings: [T1, T1] }), "T1 少者优先");
  // ④ 前三级相同时，软性问题少者优先。
  beats(mk({ findings: [] }), mk({ findings: [T2, T2] }), "软性问题少者优先");
  // 全部相同时后到者胜（同强度的完成结果前进）。
  const first = mk({ findings: [] });
  const second = mk({ findings: [] });
  assert.equal(preferM04DeliveryCheckpoint(first, second), second, "同强度时后到者胜");
});
test("dose withheld keeps the candidate visible and never emits the signed dose page", () => {
  const input = checkpointInput();
  const checkpoint = retainM04DeliveryCheckpoint(undefined, input);
  const attestation = clinicalReviewNotPerformedAttestation(input.reasoning);
  const signed = applyPrescribeContractSignature(wrap({ ...input.reasoning, clinicalReview: attestation }), signatureContext);
  const reviewed = bindM04DeliveryAttestation(checkpoint, input.reasoning, attestation, signed);
  assert.equal(renderM04DeliveryCheckpoint(reviewed, prior, "deadline"), signed, "其余原因下已签名剂量页照常交付");
  const withheld = renderM04DeliveryCheckpoint(reviewed, prior, "dose_withheld", ["儿童病例当前未配置可验证的个体化剂量规则"]);
  assert.notEqual(withheld, signed, "剂量轴收回时不得返回已签名剂量页");
  assertNonDose(withheld);
  assert.match(withheld, /党参/, "药味照常可见");
  assert.match(withheld, /儿童病例当前未配置可验证的个体化剂量规则/, "必须说明为什么不显示用量");
  const none = renderM04DeliveryCheckpoint(undefined, prior, "dose_withheld", ["已记录妊娠、哺乳或备孕阳性/可疑状态"]);
  assert.match(none, /已记录妊娠、哺乳或备孕阳性/, "无候选时同样要说明剂量轴原因");
  // 非剂量页与带剂量页同一份交付面投影（2026-10-13）：此前这一页直接渲染未投影的结果，
  // 方名「本例辨证组方」、方义「本方以本方案为基础加减」、适用栏的每例相同模板句都原样出现（合成集 S134 实测）。
  const raw = structuredClone(reviewed);
  const candidate = raw.reasoning.formula.candidates[0];
  candidate.name = "本例辨证组方";
  candidate.formulaAnalysis = `本方以本方案为基础加减。${candidate.formulaAnalysis || "党参益气健脾为君。"}`;
  candidate.applicable = "适用于与本例锁定证候“脾气虚证”及病机链一致的情况。";
  candidate.notApplicable = "证候、病机、舌脉或安全边界变化时暂停采用，并重新辨证。";
  const projected = renderM04DeliveryCheckpoint(raw, prior, "dose_withheld", ["已记录妊娠、哺乳或备孕阳性/可疑状态"]);
  assertNonDose(projected);
  assert.doesNotMatch(projected, /本例辨证组方|本方案|锁定证候|病机链一致|安全边界变化时暂停采用/, "非剂量页不得带系统内部措辞");
  assert.match(projected, /方名：自拟方/);
  assert.match(projected, /党参/);
});
test("only an exact completed attestation and signed payload can restore dose-level output", () => {
  const input = checkpointInput();
  const checkpoint = retainM04DeliveryCheckpoint(undefined, input);
  const attestation = clinicalReviewNotPerformedAttestation(input.reasoning);
  const signed = applyPrescribeContractSignature(wrap({ ...input.reasoning, clinicalReview: attestation }), signatureContext);
  const reviewed = bindM04DeliveryAttestation(checkpoint, input.reasoning, attestation, signed);
  assert.equal(renderM04DeliveryCheckpoint(reviewed, prior, "deadline"), signed);
  const later = checkpointInput(); later.reasoning.formula.candidates[0].formulaAnalysis += " 本例兼顾便溏。"; later.content = wrap(later.reasoning);
  assert.equal(retainM04DeliveryCheckpoint(reviewed, later), reviewed, "a pending later candidate cannot replace an attested result");
  assert.equal(bindM04DeliveryAttestation(checkpoint, later.reasoning, attestation, signed), checkpoint);
  const mismatch = bindM04DeliveryAttestation(checkpoint, input.reasoning, attestation, "WRONG_SIGNED_RESULT");
  assertNonDose(renderM04DeliveryCheckpoint(mismatch, prior, "deadline"));
  assert.doesNotMatch(renderM04DeliveryCheckpoint(mismatch, prior, "deadline"), /WRONG_SIGNED_RESULT/);
});

test("non-dose projection preserves measured and historical patient facts while masking proposed doses", () => {
  const input = checkpointInput();
  input.reasoning.formula.candidates[0].herbs[0].function = "补脾益气，拟用党参12g";
  input.content = wrap(input.reasoning);
  const checkpoint = retainM04DeliveryCheckpoint(undefined, input);
  assert.ok(checkpoint);
  const factualPrior = structuredClone(prior);
  const facts = ["血红蛋白58 g/L", "呕血约300mL", "既往口服二甲双胍500mg", "过敏史未提及"];
  factualPrior.pathogenesis.chain = facts.map((patientFact) => ({ ...prior.pathogenesis.chain[0], patientFact }));
  for (const candidate of [undefined, checkpoint]) {
    const output = renderM04DeliveryCheckpoint(candidate, factualPrior, "deadline");
    for (const fact of facts) assert.ok(output.includes(fact), `source fact must remain exact: ${fact}`);
    assert.doesNotMatch(output, /党参12g|无过敏史|否认过敏/);
    assert.ok(isNonDosePrescriptionText(output));
  }
  const unavailable = renderM04DeliveryCheckpoint(undefined, undefined, "deadline");
  assert.doesNotMatch(unavailable, /已完成的辨病辨证/);
  assert.match(unavailable, /没有可用.*辨病辨证/);
});

function assertConsumerReceivesSignedCandidate(result, dose) {
  // These are the actual consumer acceptance inputs: the transport marker can override a perfectly
  // parseable signed sentinel, so parsing alone is insufficient to demonstrate usable delivery.
  const transportIncomplete = result.content.includes("[TRUNCATED]") ||
    !result.content.includes("<!-- DIAGNOSIS_JSON_START -->") || !result.content.includes("<!-- DIAGNOSIS_JSON_END -->");
  const nonDose = isNonDosePrescriptionText(result.content);
  const reasoning = transportIncomplete ? undefined : parseReasoningV2(result.content);
  assert.equal(transportIncomplete, false, "preserved signed candidate must not become a manual-retry result");
  assert.equal(nonDose, false, "completed signed recovery must not be relabeled non-dose");
  assert.ok(reasoning?.contractSignature && hasBoundClinicalReviewAttestation(reasoning));
  assert.equal(reasoning.formula.candidates[0].herbs[0].dose, dose);
  // 2026-09-16 起没有模型复核环节：attestation 固定 unavailable/not_configured，签名与哈希绑定不变。
  assert.equal(reasoning.clinicalReview.status, "unavailable");
  assert.equal(reasoning.clinicalReview.unavailableReason, "not_configured");
  assert.equal(result.frames.filter((frame) => frame.content === "[END]").length, 1);
  assert.equal(result.finals.length, 1);
  assert.equal(result.telemetry.reviewStatus, "unavailable", "delivery telemetry must refer to the recovered candidate");
  assert.ok(["success", "repaired"].includes(result.telemetry.outcome));
  assert.match(result.telemetry.reasonCode, /preserved_attested_candidate/);
}

test("a final presentation-transform exception recovers the completed signed candidate", async () => {
  // 2026-09-16 起没有复核器：候选在校验投影与检查点登记两次变换成功后即已签名进检查点；
  // 随后终审对**已渲染页面**（正文在前、sentinel 在后）的变换抛错必须回收这份已签名字节，
  // 而不是退回通用兜底页。用「内容是否以 sentinel 开头」区分登记阶段与终审呈现阶段，
  // 不依赖调用次数。
  let lateFailures = 0;
  const result = await runWire({
    outputTransform: (content) => {
      if (!content.startsWith("<!-- DIAGNOSIS_JSON_START -->")) {
        lateFailures += 1;
        throw new Error("synthetic late presentation failure");
      }
      return content;
    },
  });
  assert.equal(result.requests.length, 1);
  assert.ok(lateFailures > 0, "the late presentation failure must actually have fired");
  assert.deepEqual(result.sources, [digestOf(proposal)], "已签名的保留快照只登记一次，必须对应实际首稿");
  assertConsumerReceivesSignedCandidate(result, "12g");
  assert.doesNotMatch(result.content, /GENERIC_KB_FALLBACK/);
});

test("v2 首轮和严格兜底采用同一份清洗结果时，都只认实际胜出稿的原始摘要", async () => {
  const overrides = {
    CDSS_PIPELINE: "v2", AI_TEXT_PROVIDER: "deepseek", OPENAI_API_KEY: "test-only",
    OPENAI_BASE_URL: "https://api.deepseek.com/v1", PRIMARY_PRESCRIBE_MODEL: "deepseek-flash",
    PRIMARY_STRUCTURED_FALLBACK_MODEL: "qwen3.8-flash",
  };
  const was = Object.fromEntries(Object.keys(overrides).map(k => [k,process.env[k]]));
  const bad = { ...proposal, modifications:[{ invalid:true }] };
  const { checkNonStrictStructuredContent } = await jiti.import("../src/lib/model-response-format.ts");
  Object.assign(process.env, overrides);
  try {
    const checked = checkNonStrictStructuredContent("m04_proposal",JSON.stringify(bad));
    assert.deepEqual(checked.violations, []);
    const normalized = createHash("sha256").update(checked.content).digest("hex");
    assert.notEqual(normalized,digestOf(bad));
    for (const fallback of [false,true]) {
      const result = await runWire({first:fallback ? notAProposal : bad, remainingMs:88000,
        respond: (_index,body) => body.model === overrides.PRIMARY_STRUCTURED_FALLBACK_MODEL ? bad : notAProposal});
      assert.equal(result.requests.some(r=>r.model===overrides.PRIMARY_STRUCTURED_FALLBACK_MODEL),fallback);
      assert.deepEqual(result.receipts,[{part:"prescribe",digest:digestOf(bad),
        source:{initial:digestOf(bad),normalized,steps:[]}}], "fallback="+fallback);
    }
  } finally {
    for (const [key,value] of Object.entries(was)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});

test("v2 超限注意事项先核安全再取六条，只有胜出稿的回执携带逐条原始下标和摘要", async () => {
  const configs = {
    CDSS_PIPELINE:"v2", AI_TEXT_PROVIDER:"deepseek", OPENAI_API_KEY:"test-only",
    OPENAI_BASE_URL:"https://api.deepseek.com/v1", PRIMARY_PRESCRIBE_MODEL:"deepseek-flash",
    PRIMARY_STRUCTURED_FALLBACK_MODEL:"qwen3.8-flash",
  };
  const old = Object.fromEntries(Object.keys(configs).map(k=>[k,process.env[k]]));
  const { checkNonStrictStructuredContent } = await jiti.import("../src/lib/model-response-format.ts");
  const { prescriptionAdoption, prescriptionRepairProof } = await jiti.import("../src/lib/model-adoption.server.ts");
  const lines = Array.from({length:6},(_,i)=>"观察食欲与便溏变化"+i+"。");
  const insert = (list) => ({...proposal,nonPharma:{...proposal.nonPharma,precautions:list}});
  const check = (list) => checkNonStrictStructuredContent("m04_proposal",JSON.stringify(insert(list)));
  const bad = "可自行停药。";
  const more = [lines[0],bad,...lines.slice(1)];
  const prepared = insert(more);
  const expected = [{index:1,reason:"prohibited_instruction",digest:digestOf(bad)}];
  const observed=[], listen=record=>observed.push(record);
  Object.assign(process.env,configs);
  try {
    const checked = check(more);
    assert.deepEqual(checked.violations,[]);
    assert.deepEqual(checked.precautionDrops,expected);
    assert.deepEqual(JSON.parse(checked.content).nonPharma.precautions,lines);
    const source = {initial:digestOf(prepared),normalized:digestOf(JSON.parse(checked.content)),steps:[],precautionDrops:expected};
    for (const fallback of [false,true]) {
      const result = await runWire({first:fallback?notAProposal:prepared,remainingMs:88000,
        respond: (_index,body)=>body.model===configs.PRIMARY_STRUCTURED_FALLBACK_MODEL?prepared:notAProposal});
      assert.deepEqual(result.receipts,[{part:"prescribe",digest:digestOf(prepared),source}]);
      // 完整成功路径没有触发异常回收，须直接签名交付。
      assert.equal(result.telemetry.reasonCode,"accepted");
      assert.equal(result.finals.length,1);
      assert.equal(result.frames.filter(frame=>frame.content==="[END]").length,1);
      assert.equal(result.content.includes("[TRUNCATED]"),false);
      assert.equal(isNonDosePrescriptionText(result.content),false);
      const delivered=parseReasoningV2(result.content);
      assert.ok(delivered?.contractSignature && hasBoundClinicalReviewAttestation(delivered));
      assert.equal(delivered.formula.candidates[0].herbs[0].dose,"12g");
      assert.equal(delivered.nonPharma.precautions.includes(bad),false);
    }
    // 排在第七条的普通文本仍是截断，打乱顺序后删除旧条目，不能照抄第七条。
    for (const extra of ["一般说明。",bad,"自行停药，另服3克。","间隔2小时服用。"]) {
      const reason=extra===bad?"prohibited_instruction":extra==="一般说明。"?"max_items":
        extra.includes("3克")?"dose_like":"unbound_instruction";
      assert.deepEqual(check([...lines,extra]).precautionDrops,[{index:6,reason,digest:digestOf(extra)}]);
    }
    const item = check([bad, ...lines, "一般说明。",bad]);
    assert.deepEqual(item.precautionDrops,[
      {...expected[0],index:0},{index:7,reason:"max_items",digest:digestOf("一般说明。")},{...expected[0],index:8},
    ]);
    assert.deepEqual(JSON.parse(item.content).nonPharma.precautions,lines);
    assert.equal(check([bad,...lines.slice(1)]).precautionDrops,undefined);
    assert.deepEqual(JSON.parse(check([bad,...lines.slice(1)]).content).nonPharma.precautions,[bad,...lines.slice(1)]);
    assert.ok(check([{bad},...lines]).violations.length);
    assert.ok(check([bad.repeat(100),...lines]).violations.length);
    assert.deepEqual(JSON.parse(check(Array(7).fill(bad)).content).nonPharma.precautions,[]);
    adoptionChannel.subscribe(listen);
    const original = prescriptionAdoption(JSON.stringify(prepared),undefined,undefined,checked.content,checked.precautionDrops);
    const step = prescriptionRepairProof(checked.content,"patch","result");
    const patch = prescriptionAdoption("result",step,original);
    checked.precautionDrops[0].index=99;
    patch();
    assert.deepEqual(observed[0].source,{...source,steps:[step]});
    assert.equal(JSON.stringify(observed).includes(bad),false);
    process.env.CDSS_PIPELINE="v1";
    const legacy=check(more);
    assert.equal(legacy.precautionDrops,undefined);
    assert.deepEqual(JSON.parse(legacy.content).nonPharma.precautions,more.slice(0,6));
  } finally {
    adoptionChannel.unsubscribe(listen);
    for (const [key,value] of Object.entries(old)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});

test("采纳凭据保留未经清洗的首稿身份，并在连续修复时传递清洗摘要", async () => {
  const audit = await jiti.import("../src/lib/model-adoption.server.ts");
  const { checkNonStrictStructuredContent } = await jiti.import("../src/lib/model-response-format.ts");
  const raw = JSON.stringify({ ...proposal, modifications: [{ invalid: true }] });
  const checked = checkNonStrictStructuredContent("m04_proposal", raw);
  assert.deepEqual(checked.violations, []);
  assert.notEqual(raw, checked.content);
  assert.deepEqual(JSON.parse(checked.content).modifications, []);
  const selected = [], listen = row => selected.push(row);
  const digest = text => createHash("sha256").update(text).digest("hex");
  adoptionChannel.subscribe(listen);
  try {
    const original = audit.prescriptionAdoption(raw, undefined, undefined, checked.content);
    const clean = audit.prescriptionAdoption(checked.content);
    const step = audit.prescriptionRepairProof(checked.content, "patch", "result");
    const next = audit.prescriptionAdoption("result", step, original);
    const other = audit.prescriptionAdoption("other", audit.prescriptionRepairProof("result","patch2","other"), next);
    const source = { initial:digest(raw), normalized:digest(checked.content), steps:[] };
    original();
    clean();
    next();
    other();
    assert.deepEqual(selected, [
      {part:"prescribe", digest:digest(raw), source},
      {part:"prescribe", digest:digest(checked.content)},
      {part:"prescribe", digest:digest("result"), source:{...source, steps:[step]}},
      {part:"prescribe", digest:digest("other"), source:{...source, steps:[step,
        {base:digest("result"), patch:digest("patch2"), result:digest("other"), doseIndex:null}]}},
    ]);
  } finally { adoptionChannel.unsubscribe(listen); }
});

test("旧快照修复与签名沿用原稿来源，后来的草稿和相似对象不能串用", async () => {
  const audit = await jiti.import("../src/lib/model-adoption.server.ts");
  const selected = [], listen = row => selected.push(row);
  const first = Object.freeze({}), repair = Object.freeze({}), signed = Object.freeze({});
  adoptionChannel.subscribe(listen);
  try {
    const original = audit.prescriptionAdoption(JSON.stringify(proposal));
    const rejected = audit.prescriptionAdoption(JSON.stringify(notAProposal));
    audit.rememberCheckpointDraft(first,original);
    audit.carryCheckpointDraft(first,repair);
    audit.carryCheckpointDraft(repair,signed);
    audit.rememberCheckpointDraft(signed,rejected);
    audit.publishCheckpointDraft({...signed});
    assert.deepEqual(selected,[]);
    audit.publishCheckpointDraft(signed);
    assert.deepEqual(selected,[{part:"prescribe",digest:digestOf(proposal)}]);
  } finally { adoptionChannel.unsubscribe(listen); }
});

test("a failed automatic provider repair preserves upstream attribution in normal fallback", async () => {
  const first = structuredClone(proposal);
  first.candidate.herbs[0].dose = "501g";
  const result = await runWire({ first, remainingMs: 50000, respond: () => new Response("synthetic unavailable", { status: 503 }) });
  assert.ok(result.requests.length >= 2 && result.requests.length <= 3);
  assertNonDose(result.content);
  assert.match(result.content, /模型服务暂时不可用/);
  // 2026-10-12 起首轮被驳回的候选也保留（线上 3 例空页的修复）：修复轮死于上游故障时，
  // 候选照常以非剂量交付、上游归因仍如实写出，而不是退回「尚未形成个体化候选」空页。
  assert.match(result.content, /党参/);
  assert.doesNotMatch(result.content, /尚未形成.*个体化/);
  assert.equal(result.telemetry.reasonCode, "upstream_model_unavailable");
  assert.equal(result.telemetry.outcome, "fallback");
  assert.equal(result.frames.filter((frame) => frame.content === "[END]").length, 1);
});
