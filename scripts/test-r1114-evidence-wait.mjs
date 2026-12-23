#!/usr/bin/env node
/**
 * 第一一四轮：上游检索中断时，开方不跟着等。
 *
 * 规划器查西药说明书走 EviMed，自带 12 秒 × 4 次重试；2026-12-22 上游超时，正式机两份开方在主生成之前各等了约 50 秒。
 * 现在与 AI 提名中成药走同一个有上限的等法：到点按「没有核对到」处理，检索照常跑完进缓存，下一次直接命中；按时返回的照旧采用。
 * 2026-12-23 第一一五轮起西药先查本机说明书库，布洛芬缓释胶囊本机就有；这套钉的是 EviMed 那条路的等法，所以关掉本机库
 *（CDSS_LOCAL_WESTERN_LABELS=false 时须与此前完全相同，这里一并钉住）。
 */
import assert from "node:assert/strict";
import { createJiti } from "jiti";

Object.assign(process.env, {
  NODE_ENV: "test", AI_TEXT_PROVIDER: "openai-compatible", OPENAI_API_KEY: "test-only-placeholder", OPENAI_BASE_URL: "https://models.invalid/v1", OPENAI_MODEL: "deepseek-flash",
  MEDICINE_PLANNER_MODEL: "deepseek-flash", CONTROLLED_TERMINOLOGY_MODEL: "deepseek-flash", CDSS_TEXT_MODEL_ALLOWED_HOSTS: "models.invalid", CDSS_DECISION_MODEL: "off", CDSS_MODEL_CALL_MEMO: "false",
  EVIMED_INSTRUCTION_API_URL: "https://stub.evimed.com/instruction", EVIMED_INSTRUCTION_API_KEY: "test-only-placeholder", EVIMED_EVIDENCE_RETRY_ATTEMPTS: "0", CDSS_EVIDENCE_FETCH_CACHE: "true", CDSS_LOCAL_WESTERN_LABELS: "false",
});
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": "/dev/null" } });
const planner = await jiti.import("../src/lib/medicine-candidate-planner.server.ts");
const evimed = await jiti.import("../src/lib/evimed-guide.ts");

const LABEL = { code: 200, data: { nmpa: [{ genericNames: "布洛芬缓释胶囊", enterpriseName: "示例药企", approvalNumber: "国药准字H00000000", specifications: "0.3g", indication: "用于缓解头痛、关节痛", contraindications: "对本品过敏者禁用", dosage: "成人口服，一次1粒" }] } };
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const picks = { westernMedicines: [{ genericName: "布洛芬缓释胶囊", correspondingProblem: "头痛" }], localEvidenceIds: [], patentMedicines: [] };
let release, lookups = 0;
globalThis.fetch = async (url) => {
  if (String(url).startsWith("https://stub.evimed.com/")) { lookups += 1; await release; return json(LABEL); }
  return json({ id: "x", object: "chat.completion", created: 0, model: "deepseek-flash", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(picks) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
};
const notes = []; const info = console.info; console.info = (...parts) => { notes.push(parts); };
const state = (id) => ({ id, phase: "prescribe", patient: { sex: "女", age: 40 }, chiefComplaint: "头痛3天", symptoms: { presentHistory: "头痛3天" }, conversation: [],
  reasoningDiagnose: { overview: { tcmDiseaseName: "头痛", primarySyndrome: "气滞证", primarySyndromeBasis: ["头痛"] }, therapy: { overallMethod: "理气止痛" }, westernDiagnosis: { primary: { name: "头痛待查", supportingFacts: ["头痛3天"] } } } });
const western = (plan) => plan.candidates.filter((item) => item.type === "西药").map((item) => item.name);

let passed = 0; const failures = [];
const check = async (name, fn) => { try { await fn(); passed += 1; } catch (error) { failures.push(`${name}\n    ${String(error?.message || error).split("\n").slice(0, 8).join("\n    ")}`); } };

await check("1 上游不回时约 4 秒收手，按没有核对到处理", async () => {
  let open; release = new Promise((resolve) => { open = resolve; });
  const startedAt = Date.now();
  const plan = await planner.planEvidenceBoundMedicineCandidates(state("r1114-a"));
  const waited = Date.now() - startedAt;
  assert.ok(waited >= 3_500 && waited < 6_500, `等了 ${waited} 毫秒`);
  assert.deepEqual(western(plan), []);
  assert.equal(lookups, 1);
  assert.ok(notes.some(([label, detail]) => label === "[tcm-cdss:timing] instruction_evidence_budget" && detail.budgetMs === 4_000));
  open(); await new Promise((resolve) => setTimeout(resolve, 50));
});
await check("2 那次检索跑完进了缓存，下一次直接采用", async () => {
  const plan = await planner.planEvidenceBoundMedicineCandidates(state("r1114-a"));
  assert.deepEqual([western(plan), lookups], [["布洛芬缓释胶囊"], 1]);
});
await check("3 按时返回的照旧采用，不提前收手", async () => {
  evimed.resetExternalEvidenceCacheForTests(); lookups = 0;
  release = new Promise((resolve) => setTimeout(resolve, 1_200));
  const plan = await planner.planEvidenceBoundMedicineCandidates(state("r1114-a"));
  assert.deepEqual([western(plan), lookups], [["布洛芬缓释胶囊"], 1]);
});
await check("4 AI 提名的中成药走同一个等法，上限 1.5 秒", async () => {
  evimed.resetExternalEvidenceCacheForTests(); release = new Promise(() => {});
  const startedAt = Date.now();
  const resolved = await planner.medicinePlannerTestHooks.resolveProposedPatentMedicine({ name: "示例安痛片", correspondingProblem: "头痛" }, 0, "头痛3天", []);
  const waited = Date.now() - startedAt;
  assert.equal(resolved, undefined);
  assert.ok(waited >= 1_300 && waited < 3_000, `等了 ${waited} 毫秒`);
});
console.info = info;
if (failures.length) { console.error(`r1114 evidence wait: ${passed} passed, ${failures.length} failed\n\n${failures.join("\n")}`); process.exit(1); }
console.log(`r1114 evidence wait: ${passed} checks passed`);
process.exit(0);
