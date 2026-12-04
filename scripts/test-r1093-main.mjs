// 第七十二轮（2026-12-04）主套件：舌象识别改走 deepseek-flash（GLM 只作回退）、开方定稿后的随访预取不再多抽一次事实。
// 每条断言都有反证（~/runlogs/r1018/work/r1093/cp/）。夹具为合成病例与合成图片，不含患者数据；模型调用全部用桩。
import assert from "node:assert/strict";
import fs from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const vision = await jiti.import("../src/lib/tongue-vision-model.ts");
const output = await jiti.import("../src/lib/tongue-vision-output.ts");
const api = await jiti.import("../src/lib/diagnosis-api.ts");
const prompts = await jiti.import("../src/lib/diagnosis-prompts.ts");
const prefetch = await jiti.import("../src/lib/stage-prefetch.server.ts");
const { normalizeCaseStateInput } = await jiti.import("../src/lib/diagnosis-types.ts");

const check = async (id, title, run) => {
  if (process.env.R1093_CHECK && process.env.R1093_CHECK !== id) return;
  try { await run(); console.log(`✓ ${id} ${title}`); } catch (error) { process.exitCode = 1; console.error(`✗ ${id} ${title}\n${error.stack}`); }
};
const VISION_ENV = ["AI_TEXT_PROVIDER", "AI_PROVIDER", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "BAILIAN_QWEN_API_KEY",
  "BAILIAN_QWEN_BASE_URL", "BAILIAN_QWEN_MODEL", "GLM_API_KEY", "GLM_VISION_ENABLED", "GLM_VISION_MODEL", "TONGUE_VISION_PROVIDER",
  "TONGUE_VISION_MODEL", "CDSS_TEXT_MODEL_ALLOWED_HOSTS", "CDSS_DEEPSEEK_ALLOWED_HOSTS", "CLINICAL_FACTS_MODEL", "CDSS_M04_FINAL_CANDIDATE_M05_PREFETCH"];
const withEnv = async (values, run) => {
  const saved = Object.fromEntries(VISION_ENV.map((key) => [key, process.env[key]]));
  for (const key of VISION_ENV) delete process.env[key];
  Object.assign(process.env, values);
  try { return await run(); } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
};
// 生产形状：主文本供应商是百炼千问，DeepSeek 是另一家族（小任务与首轮生成都走它）。
const PROD_SHAPE = {
  AI_TEXT_PROVIDER: "bailian-qwen", BAILIAN_QWEN_API_KEY: "synthetic-qwen", BAILIAN_QWEN_BASE_URL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  BAILIAN_QWEN_MODEL: "qwen3.8-flash", OPENAI_API_KEY: "synthetic-deepseek", OPENAI_BASE_URL: "https://api.deepseek.com", OPENAI_MODEL: "deepseek-flash",
};
const withFetch = async (handler, run) => {
  const saved = globalThis.fetch; const calls = [];
  globalThis.fetch = async (input, init) => { calls.push({ url: String(input?.url || input), body: init?.body ? JSON.parse(init.body) : undefined }); return handler(input, init); };
  try { await run(calls); return calls; } finally { globalThis.fetch = saved; }
};
const sse = (chunks) => new Response(chunks.map((text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`).join("") + "data: [DONE]\n\n",
  { headers: { "content-type": "text/event-stream" } });
const frames = async (response) => (await response.text()).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const IMAGE = "data:image/png;base64,synthetic-no-patient-image";
const DX = { tongue: "舌淡红，苔薄白", tongueDx: { schemaVersion: "tongue-dx-v1", quality: { score: 0.8, issues: [], needRetake: false }, tongueBody: { color: "淡红", shape: [], posture: [] }, coating: { color: "白", thickness: "薄", moisture: "润", greasiness: null, peeling: null }, sublingualVeins: { color: null, distension: null, source: null }, clinicalEvidenceLevel: "supportive", summaryText: "舌淡红，苔薄白" } };

// ---------- 1 舌象识别：缺省 deepseek-flash，GLM 只作回退 ----------
await check("1.1", "生产形状（主文本是百炼）下缺省供应商就是 DeepSeek：按家族取 api.deepseek.com 与 DeepSeek 密钥，模型 deepseek-flash，关思考", () => withEnv(PROD_SHAPE, () => {
  const config = vision.getTongueVisionModelConfig();
  assert.equal(config.provider, "deepseek");
  assert.equal(config.configured, true);
  assert.equal(config.endpoint, "https://api.deepseek.com/chat/completions");
  assert.equal(config.apiKey, "synthetic-deepseek");
  assert.equal(config.model, "deepseek-flash");
  assert.deepEqual(config.requestTuning.thinking, { type: "disabled" });
}));
await check("1.2", "DeepSeek 只有 deepseek-flash 能看图：换成 deepseek-v4-pro 不可用；没有 DeepSeek 密钥不借 GLM 的；GLM 回退照旧可用", () => withEnv({ ...PROD_SHAPE, GLM_API_KEY: "synthetic-glm" }, () => {
  process.env.TONGUE_VISION_MODEL = "deepseek-v4-pro";
  assert.equal(vision.getTongueVisionModelConfig().configured, false);
  assert.equal(vision.getTongueVisionModelConfig().disabledReason, "unsupported_vision_model");
  delete process.env.TONGUE_VISION_MODEL;
  delete process.env.OPENAI_API_KEY;
  assert.equal(vision.getTongueVisionModelConfig().configured, false);
  process.env.TONGUE_VISION_PROVIDER = "glm";
  const glm = vision.getTongueVisionModelConfig();
  assert.equal(glm.configured, true);
  assert.equal(glm.endpoint, "https://open.bigmodel.cn/api/paas/v4/chat/completions");
}));
await check("1.3", "格式兜底：代码块里的识别 JSON 补上约定标记；已有标记、非 JSON、无舌象字段的原样返回", () => {
  const fenced = "```json\n" + JSON.stringify(DX) + "\n```";
  const wrapped = output.normalizeTongueVisionContent(fenced);
  assert.match(wrapped, /^<!-- DIAGNOSIS_JSON_START -->\n/);
  assert.match(wrapped, /\n<!-- DIAGNOSIS_JSON_END -->$/);
  assert.deepEqual(JSON.parse(wrapped.split("\n").slice(1, -1).join("\n")), DX);
  const sentinel = `<!-- DIAGNOSIS_JSON_START -->\n${JSON.stringify(DX)}\n<!-- DIAGNOSIS_JSON_END -->`;
  assert.equal(output.normalizeTongueVisionContent(sentinel), sentinel);
  assert.equal(output.normalizeTongueVisionContent("图片模糊，无法识别"), "图片模糊，无法识别");
  assert.equal(output.normalizeTongueVisionContent("```json\n{\"other\":1}\n```"), "```json\n{\"other\":1}\n```");
});
await check("1.4", "识别流：DeepSeek 分段写出代码块 JSON，调用方收到的是一段带标记的结果再 [END]；请求发往 DeepSeek、带图、关思考", () => withEnv(PROD_SHAPE, async () => {
  const fenced = "```json\n" + JSON.stringify(DX) + "\n```";
  const calls = await withFetch(() => sse([fenced.slice(0, 40), fenced.slice(40, 120), fenced.slice(120)]), async () => {
    const response = await api.callDiagnosisStream("舌象识别合成提示", "glm", { tongue: IMAGE }, "collect");
    const content = (await frames(response)).filter((frame) => frame.content).map((frame) => frame.content);
    assert.equal(content.length, 2);
    assert.match(content[0], /^<!-- DIAGNOSIS_JSON_START -->/);
    assert.equal(content[1], "[END]");
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(calls[0].body.model, "deepseek-flash");
  assert.deepEqual(calls[0].body.thinking, { type: "disabled" });
  assert.deepEqual(calls[0].body.messages[0].content[1], { type: "image_url", image_url: { url: IMAGE } });
}));
await check("1.5", "舌象提示词不再写模型名，并且仍不带任何病例文本栏位", () => {
  const text = prompts.buildTongueVisionPrompt();
  assert.doesNotMatch(text, /GLM/);
  assert.doesNotMatch(text, /## 患者输入|"""/);
  assert.match(text, /DIAGNOSIS_JSON_START/);
});
await check("1.6", "生产编排缺省 deepseek，.env.example 同口径", () => {
  assert.match(fs.readFileSync("docker-compose.yml", "utf8"), /TONGUE_VISION_PROVIDER: \$\{TONGUE_VISION_PROVIDER:-deepseek\}/);
  assert.match(fs.readFileSync(".env.example", "utf8"), /^TONGUE_VISION_PROVIDER=deepseek$/m);
});

// ---------- 2 开方定稿后的随访预取：用带租户标识的请求病历，不再多抽一次事实 ----------
const recordState = (customerId) => normalizeCaseStateInput({ id: "r1093-prefetch", chiefComplaint: "胃脘隐痛3天", patient: { sex: "男", age: 40 },
  symptoms: { presentHistory: "胃脘隐痛3天，进食后加重，无黑便。" }, ...(customerId ? { customerId } : {}) });
const reasoning = { schemaVersion: "tcm-cdss-reasoning-v2", stage: "prescribe", formula: { candidates: [], patentAndWestern: [], modifications: [] } };
const factsCalls = (calls) => calls.filter((call) => /chat\/completions/.test(call.url)).length;
await check("2.1", "没有租户标识的病历（脱敏后的那份）不做随访预取：不发任何模型请求", () => withEnv({ ...PROD_SHAPE, CLINICAL_FACTS_MODEL: "qwen3.8-max" }, async () => {
  const calls = await withFetch(() => Response.json({ choices: [{ message: { content: "{}" } }] }), async () => {
    await prefetch.prefetchAssessFollowupFromFinalCandidate(recordState(undefined), reasoning);
  });
  assert.equal(factsCalls(calls), 0);
}));
await check("2.2", "对照：带租户标识的病历照常预取（会走到事实抽取的模型请求）", () => withEnv({ ...PROD_SHAPE, CLINICAL_FACTS_MODEL: "qwen3.8-max" }, async () => {
  const calls = await withFetch(() => Response.json({ choices: [{ message: { content: "{}" } }] }), async () => {
    await prefetch.prefetchAssessFollowupFromFinalCandidate(recordState("test-hospital"), reasoning);
  });
  assert.ok(factsCalls(calls) >= 1, "the tenant-bound prefetch must still run");
}));
await check("2.3", "开方路由把带租户标识的请求病历交给定稿模块，定稿模块的随访预取用它而不是送模型前脱敏的那份", () => {
  const route = fs.readFileSync("src/app/api/diagnosis/prescribe/route.ts", "utf8");
  assert.match(route, /structuredCaseState: safeState,\n\s*structuredRequestCaseState: parsed\.caseState,/);
  const delivery = fs.readFileSync("src/lib/m04-final-delivery.server.ts", "utf8");
  assert.match(delivery, /const prefetchState = context\.structuredRequestCaseState as CaseState \| undefined;/);
  assert.match(delivery, /prefetchAssessFollowupFromFinalCandidate\(prefetchState, final\)/);
  assert.doesNotMatch(delivery, /prefetchAssessFollowupFromFinalCandidate\(caseState, final\)/);
});
