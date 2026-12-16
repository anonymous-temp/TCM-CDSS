# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

> **Next.js 16 — read before writing framework code.** Per AGENTS.md, this is not the Next.js in your training data. The bundled docs are the source of truth: `node_modules/next/dist/docs/` (e.g. `01-app/01-getting-started/16-proxy.md`, `01-app/04-glossary.md`). The most consequential rename here: **there is no `middleware.ts`** — request gating lives in `src/proxy.ts`, which exports `proxy()` + `config.matcher`.
>
> **This file is the single source of project guidance.** AGENTS.md (read by other coding agents) carries only the Next.js notice, a pointer here and a few hard rules; until 2026-09-25 it was a parallel Chinese copy of most of this file and the two had drifted apart in at least six places. Update this file, not a second copy.

## What this is

中医 CDSS — an outpatient Traditional Chinese Medicine clinical decision support "copilot". A doctor enters a case (一诉五史 / vitals / 四诊 / labs); the system does red-flag screening, gap-driven follow-up, western + TCM diagnosis, pathogenesis breakdown, candidate herbal/patent-medicine prescriptions, prescription-risk warnings, and follow-up planning. It is **advisory only** — every conclusion must trace to a patient fact, a deterministic rule hit, or a knowledge-base/evidence entry, or be explicitly marked "证据不足/待检索". Never let the model output hard verdicts, fabricated citations, or bypass the deterministic safety layer.

## Commands

```bash
npm run dev                 # next dev (Turbopack); root → /diagnosis; login at /login
npm run build && npm start  # standalone production build + serve
npm run lint                # eslint --max-warnings=0 — warnings fail, treat them as errors
npm run typecheck           # tsc --noEmit — run this after edits to src/lib
npm run verify:release      # THE release gate: typecheck + lint + test:deterministic + test:deterministic:fresh-artifacts (no build: deploys compile via scripts/deploy/prebuild-local.sh)
npm run build:tcm-knowledge # regenerate src/data/tcm-knowledge.json (needs external CSVs, see below)
# Pure unit tests — no server needed; they exercise the deterministic safety/facts/contract layer.
# All live under scripts/test-*.mjs via jiti (TS imports) or node --test / --experimental-strip-types.
npm run test:deterministic        # chains all deterministic suites in order, fail-fast; ~16 min on an idle machine
npm run test:deterministic:parallel  # same suites, 2 at a time, keep going and list every failure at the end; ~9 min.
                                  # Use this while iterating and for the release run; don't run it next to arms or a build.
npm run test:deterministic:fresh-artifacts  # 只把「本机若有归档则一并扫描」的 4 个套件在
                                  # CDSS_IGNORE_LOCAL_ARTIFACTS=1 下再跑一遍（~4s）。同一提交可能
                                  # fresh clone 绿、留有归档的机器红，2026-08-15 实测带着红上线过；
                                  # 开关只对经 scripts/lib/local-artifacts.mjs 读归档的套件起作用，
                                  # 名单与静态自检在 scripts/lib/gate-local-state.mjs。
npm run test:deterministic:fresh  # 整条闸门 fresh 态（以前 verify:release 跑它，~3.7 分钟；现为手动选项）
npm run test:pediatric-dose-rule  # 儿童年龄分数法（档位/逐味上限/禁慎用药/合同/编译/婴幼儿喂养词）
npm run test:pediatric-vitals     # 未满 12 岁生命体征分档 + 年龄记录冲突按数值比较
npm run test:kb-gap-ratchets      # 方剂/药味目录缺口的常驻判据（解析残片、章节标题冒充方名、出处简称、别名错链…）
npm run test:safety-mutations     # ONE suite — this is how you run a single test
npx jiti scripts/test-safety-mutation-matrix.mjs   # same suite, bypassing npm (faster iteration)
npm run test:clinical-facts       # clinical-facts.ts additive backstop + schema rejects
npm run test:stage-contract       # M03/M04 structured-stream contracts + sentinel boundaries
npm run test:rxaudit-contract     # 本地处方核对（十八反/十九畏、缺剂量、服法、现用药）+ 对外冻结的收据词表
npm run test:stream-safety        # diagnosis-structured-repair (sentinel-aware repair)
npm run test:gi-alarm-features    # 上消化道警示征象 + 咖啡样呕吐物构词式；含一条 M02↔安全门防漂移断言
npm run test:colloquial-redflag   # 口语化表述的红旗覆盖（卒中口语走硬门 / 出血口语走提示档）
npm run test:customer-request-shape # 甲方真实传参形状：6 类风险 × 无追问/跳过/一题/两题 必须同一闸门结论
npm run test:delivered-surface    # 交付面投影：哪些字段不带内容、系统句式换临床写法；结构逐字段不变、幂等
npm run test:textbook-syndromes   # 教材病—证—法—方对照：候选检索、病名/治法/方名锚定、教材加减触发
# Live HTTP regressions — REQUIRES A RUNNING SERVER and matching CDSS_API_TOKEN.
npm run regress:tcm-cdss    # golden-case regression harness (100+ requests, see below)
npm run regress:robustness  # 真实公开医案压测；断点续跑，REEVALUATE=1 可离线重评已落盘结果
npm run regress:incompatibility  # 药味工作台改方后重新审方：十八反类别展开 / 超药典上限 / 阴性对照
npm run regress:facts-class-parity # 开放语言整类 parity：直连事实模型，按 fixture 各句采样 N 次（RUNS/CLASS_FILTER/SET_FILTER）
node scripts/regress-customer-shape.mjs <cases.json> <outDir>  # 按甲方传参形状跑全链路；缺省直调路由（CDSS_ENV_FILE），BASE_URL 则打已部署服务
```

There is **no jest/vitest/playwright config**, but the deterministic layer has a real unit-test suite: **~200 scripts under `scripts/test-*.mjs`, each wired to a `test:*` npm script and registered in the gate** (the runner's preflight enforces that; run `node scripts/run-deterministic-regression.mjs --list` for the current count), that import `src/lib/*.ts` directly (via `jiti`, or `node --test` / `--experimental-strip-types`) and assert with `node:assert`. They need no server. **There is no name filter and no watch mode** — a single suite is just its own npm script (`npm run test:<name>`), which is what you should run while iterating; save the full chain for the end.

`npm run test:deterministic` (`scripts/run-deterministic-regression.mjs`) chains the registered `test:*` suites — the array in that file is the registry. **Before the first suite it fails loudly if any `test:*` npm script is neither registered nor listed with a reason in its `NOT_IN_GATE` table** (the runner itself, `*-live` suites), and if a suite reads `artifacts/` or a `src` file gains an `artifacts/runtime` default path without being declared in `scripts/lib/gate-local-state.mjs`. `--list` runs only those checks and prints the selection; `--only=test:a,test:b` runs a subset. It spawns each via `npm run`, fails fast on the first non-zero exit, and points each suite's runtime state (terminology cache, drug inventory, customer registry, tenant audit — `cwd/artifacts/runtime/*` by default) at a fresh temp dir, so files left on this machine can't leak into results (two suites used to append to the checkout's `tenant-audit.ndjson` and fail when it was unusable). Its per-entry comments are the best available changelog of which customer defect each suite pins — read them before deleting or weakening an assertion.

**Running the gate faster (2026-11-30).** Measured on an idle machine (4 cores, 7 GB): the 375 suites take 15.7 min one at a time and 8.7 min two at a time, with no failures either way. Timing is flat: the median suite takes 2 s, the slowest ten take 20% of the total, and no suite peaks above 1.4 GB. The runner (`scripts/lib/deterministic-runner.mjs`, pinned by `test:deterministic-runner`) takes:
- `--jobs=N` — run N suites at once (1–16). Output is buffered: a passing suite prints one line, a failing one prints its whole output. Results are reported in registry order.
- `--keep-going` — don't stop at the first failure; list them all at the end. The exit code is still non-zero.
- `--min-free-mb=M` (default 1600) — while a suite is running, don't start another until this much memory is available. Under memory pressure the run therefore falls back to sequential instead of being OOM-killed.
- `--report=FILE` — write per-suite status and duration as JSON.

The default (no flags) is unchanged: sequential and fail-fast, which is what `verify:release` runs. The gate's first run in round 67 took 53 min. Half of that was a typecheck waiting for memory while measurement arms and counter-proofs shared the machine, so run the gate alone.

The **live** HTTP safety net is `scripts/regress-tcm-cdss.mjs` — start `npm run dev` (or a prod server) first, then:

```bash
BASE_URL=http://localhost:3000 CDSS_API_TOKEN=<token> npm run regress:tcm-cdss
```

It fires 100+ requests, asserts on red-flag handling, negated history, safety-net false-positive avoidance, post-prescription risk, KB search, boundary inputs and auth bootstrap, prints a JSON summary, and exits 1 on any failure. `CDSS_API_TOKEN` must match the server's, or auth-gated routes 401. Treat this as the golden baseline: run it before and after any change to the diagnosis pipeline or safety layer.

**打远端环境时,本地环境必须配齐,否则失败数以千计却与被测服务无关。** 这一类已栽过两次
(`c5f3dc1`「245 条失败里 233 条是本地少一个环境变量」;2026-08-29 打生产时 2819 条全部源于缺
租户鉴权三件套)。放大机制:**M03 合同签名绑定 clientId**——本地没配客户鉴权时
`authorizeCustomerId(…, required=false)` 返回 `LOCAL_DEVELOPMENT_CLIENT_ID`,服务端用真实
clientId 重算,于是每个需要已签名 M03 的用例全线 `409 invalid_m03_signature` 并级联。
必需变量与排障开关见 `scripts/regress-tcm-cdss.mjs` 头部注释;其中易漏的是
`CDSS_API_CLIENT_ID` / `CDSS_API_CUSTOMER_IDS` / `CDSS_DEFAULT_CUSTOMER_ID`,
且 `CDSS_CUSTOMER_ID` 必须取 `CDSS_API_CUSTOMER_IDS` **静态白名单**里的值(生产为 `hospital-a`/`hospital-b`)——
只存在于服务端注册表的租户会让本地签名直接抛 `Cannot sign M03 without an authorized customer binding`。

还有一条与被测代码无关的硬约束:**生产的模型调用限流是 60 次 POST/10 分钟**(9 条模型路由,按 token+租户计),
而本 harness 一轮打几百次且无节流开关。直接打生产会有几百条 429 并级联出数千条断言失败(2026-08-29 实测
2882 条里带状态码的 100% 是 429)。要在生产上跑完整一轮,必须临时抬高 `CDSS_MODEL_RATE_LIMIT_PER_10_MIN`
再复原;抬高后实测降到 **25 条**,其余全部是限流噪声。

## Architecture

### Current reality vs. the docs — read this first

`docs/*.md` describe an **aspirational LangGraph/ReAct rebuild** (`/api/tcm-cdss/run`, SSE, a unified `TcmCdssAiSupportPayload`, structured-JSON prescriptions). **None of that is built.** The current implementation is a **linear M01–M05 pipeline** streaming Markdown+NDJSON, with the frontend doing flow orchestration. The docs themselves say (§20) not to mistake the compatibility layer for the target. When a doc type/endpoint doesn't exist in `src/`, it's a target spec, not something to call.

### Request flow

`src/app/diagnosis/DiagnosisClient.tsx` (a ~9.7k-line client component) drives the whole clinical flow and calls the stage routes under `src/app/api/diagnosis/`. Routes are thin — validate → deterministic safety gate → build prompt → stream — with all logic in `src/lib/`.

| Route | Stage | Notes |
|---|---|---|
| `collect` | M01 | Structure free text; tongue image → **deepseek-flash vision** by default since 2026-12-04 (`TONGUE_VISION_PROVIDER=deepseek`; `glm` is the rollback), **on unless `GLM_VISION_ENABLED=false`** (the switch keeps its old name). Only that explicit opt-out rejects uploads — there is never a silent fallback between providers or to the text model |
| `question` | M02 | Generate **one** follow-up question (`PRIMARY_QUESTION_MODEL`; see "10.12 customer evaluation remediation" for the question policy and the no-answer precompute), then a **deterministic** plan finalizer (drop questions the record already answers or whose options aren't mutually exclusive, neutralize leading rationales, fall back to a server-owned question if the plan empties). The model reviewer that used to run here was removed 2026-09-25: it was the same model as the generator, and on 34 replayed cases it removed 13 questions vs the deterministic path's 14, with disagreements in both directions, for +1.2 s per call. The emitted `completeness` object is computed by the route from the record, not by the model |
| `question/interpret` | M02 | **Deterministic** since 2026-09-25 and no longer called by the page, which writes each typed answer verbatim into its question's field. The endpoint stays for API callers: answers are attributed per question by the `问题<id>：` prefixes the page uses (single-question plans take the whole answer), blanket answers (都没有/不清楚) go through the governed vocabulary, and an unattributable blob returns `200 {ok:false, failure.code:"answer_not_attributable"}` so the caller keeps the raw words. Why: on 65 doctor-style answers to real M02 questions the old model interpreter trimmed 30 (dropping e.g. 「降压药一直吃着」「烟抽二十年」「无紫绀咯血」), wrote nothing for 14 (e.g. 「说不清有无黑便」) and failed 2, at p50 2.6 s |
| `diagnose` | M03 | Western dx + TCM syndrome + pathogenesis; gated by safety + completeness=C; attaches the clinical-facts backstop first |
| `prescribe` | M04 | Herbal prescription; also requires an actionable M03 diagnosis |
| `assess` | M05 | **Split as of 2026-08-10.** The *safety verdict* (最高提示强度 / 综合风险判断 / 评级依据 / 医生需确认事项) stays fully deterministic off the local prescription checks — the model never writes a risk verdict. The *clinical content* (复诊评估重点 / 疗效评价口径 / 生活管理 / 六维里挑哪几维) is now model-authored per case via `m05-followup-authoring.server.ts`, validated against a governed prohibition table (`tcm-patient-instruction-prohibitions.source.json`) plus the reused `PRECAUTION_DOSE_LIKE`, falling back verbatim to the old template on any failure. Before this, 生活管理 was one hardcoded sentence identical for every patient and `sixHealthFollowupTable()` took no arguments. The route also runs `maybeAttachClinicalFactsBackstop`, which calls the model — so "M05 makes no LLM calls" was never accurate and is now doubly wrong |
| `red-flags` | — | Deterministic red-flag / safety summary for the current case state |
| `post-prescription-risk` | — | Re-checks a workbench-edited prescription with the **local deterministic checks** (`local-prescription-checks.ts`: 十八反/十九畏, pharmacopoeia dose bounds, missing/unparseable dose, regimen, current-medication scope) and signs a version receipt. The Lingxi external audit was removed 2026-09-25 (owner: never to be enabled); the receipt keeps its frozen vocabulary (`source:"skipped"`, `auditReason:"rxaudit_disabled"`, `auditResult:"NOT_SUBMITTED"`) because integrators and signed receipts depend on it. Missing structured herbs stays fail-closed |
| `emergency-clearance` | — | Doctor explicitly clears an urgent-disposition hold (`emergency-clearance.server.ts`); the clearance is validated + re-stripped on every subsequent read, so a stale/forged one can't ride along in `caseState` |
| `terminology/confirm` | — | Doctor confirms one controlled-vocabulary mapping (`tcm_syndrome` / `icd10` **only** — other namespaces are rejected by name, not silently ignored) |
| `snapshot` | — | Encrypted case-state snapshot (AES-256-GCM, `CASE_SNAPSHOT_ENCRYPTION_KEY`); binds auth to snapshot owner |
| `his-scheme` | — | Builds HIS "AI 诊疗支持方案" JSON (`src/lib/his-scheme.ts`) |
| `health`, `model-health`, `tcm-knowledge/search`, `tcm-knowledge/herb-function` | — | Status/health + local KB search. Note `health` is under `/api/diagnosis/`, `model-health` is top-level `/api/model-health`. `health?strict=1` returns `strictReady` and **503s when false** — it ANDs the per-stage models + evidence + tongue-vision-if-required + snapshot encryption + reasoning signing + customer authorization + clinical-facts extractor + TCM-treatment config + **rate-limit identity** (that last one is why prod must set `CDSS_TRUST_PROXY_HEADERS` behind a header-scrubbing proxy). Controlled terminology and syndrome rerank fail open (their failure falls back to deterministic behaviour), so since 2026-09-25 they are reported in `degradedReasons` but no longer block `strictReady`. `strict=1` also fires **live probes** of evidence / facts / tongue-vision / terminology in parallel, so it is slow and costs real upstream calls. Docker's healthcheck hits the **non-strict** form by default (live probes paused 2026-09-20: a strict call every 60 s cost ~1000 upstream model calls a day). Non-strict still computes `strictReady` from configuration, so a new unconfigured dependency still marks the container unhealthy. `CDSS_HEALTHCHECK_LIVE_PROBES=true` restores live probes. `model-health?check=1` makes one live call **per configured model family** (DashScope and DeepSeek since 2026-09-25 — before, only the primary family was probed, so a DeepSeek outage would have passed deploy verification); `verify:deployed-image` requires every family ok. Both health endpoints apply the same public-view redaction (`health-public-view.ts`); the full view needs `?diagnostics=1` **and** `CDSS_HEALTH_DIAGNOSTICS=true` |
| `auth/access` | — | Token → UI cookie login; timing-safe compare, rate-limited (8 fails / 10-min lock) |

### Model / streaming layer — `src/lib/diagnosis-api.ts`

`callDiagnosisStream(prompt, backend, images, kind)` is the single entry point. Backends: `deepseek`/`openai` → primary OpenAI-compatible model; `glm` → GLM vision (tongue-image extraction only). EviMed is not a model backend; it is injected separately as multi-source evidence context in M03/M04 prompts.

- **Per-stage models (see `.env.example`; owner decision 2026-09-19: Qwen two tiers only, `qwen3.8-flash` + `qwen3.8-max`; owner 2026-09-24: first passes move to `deepseek-flash` behind a strict-schema net).** The provider is `AI_TEXT_PROVIDER=bailian-qwen` (DashScope compatible-mode). Production sets every model variable explicitly in the release override (`artifacts/tencent-release-20260924-dsfirst/release-ops/production.override.yml` on the host; `…-20260919-qwen38/…` is the all-Qwen rollback), so the runtime env's leftover values do not leak in. History: 2026-09-11→09-19 production ran every text phase on `deepseek-flash`, whose `json_object` mode does not enforce the schema — the M03 Western half came back as misnested JSON on every case and the page showed the placeholder diagnosis. Both remaining tiers enforce strict JSON Schema; that is the reason for the switch back:

  | Phase | Model | Why |
  |---|---|---|
  | **First passes: M02 追问, M03 both halves, M04** | **`deepseek-flash`** via `PRIMARY_QUESTION_MODEL` / `PRIMARY_DIAGNOSE_MODEL` / `PRIMARY_PRESCRIBE_MODEL`, with **`PRIMARY_STRUCTURED_FALLBACK_MODEL` = `qwen3.8-flash`** as the strict net | **Since 2026-09-24 (speed).** Paired replay of this week's real prompts, sent from the production host: Western half 24→8 s, TCM half 29→10 s, M04 27→11 s, M02 15→4 s; production p50 was M02 15.5 s / M03 43 s / M04 40 s, almost all Qwen decode (~60 tok/s vs DeepSeek ~200). DeepSeek only has `json_object`, which is what broke 9/11–9/19, so three things are load-bearing: ① the M03 halves get the **same provider schema** in the system message (`structuredOutputSchemaInstruction`; Western half 0/18 → 18/18 compliant, TCM half 12/18 → 18/18; M04 deliberately gets none — it went 14/14 → 11/14 with it) plus a restatement of the prompt's own per-axis `resolution` rule (DeepSeek otherwise writes `bounded` on all three axes in 16/18); ② the server validates every non-strict first pass against that same schema (`checkNonStrictStructuredContent`: completes only *trailing* missing brackets, clamps arrays over `maxItems` — zod would `.catch([])` the whole array — treats `""`/omitted nullable fields as absent, tolerates server-owned keys; anything else is a violation); ③ a violation, a connect failure or any non-2xx (402 included) regenerates **the same prompt** on the strict fallback (non-streamed), so the quality floor is the pre-change behaviour. Endpoints resolve per model family everywhere (`textModelConfigForModel`), so repair rounds and facts stay on DashScope. `health` reports `question/diagnose/prescribe_model_not_configured` per stage. Telemetry: `non-strict structured output violates provider schema`, `structured_strict_fallback`. Rollback = set the three stage variables back to `qwen3.8-flash`, no rebuild |
  | Medicine planner | `BAILIAN_QWEN_MODEL` = `qwen3.8-flash` | Follows the provider base model |
  | **Small json_object tasks** (terminology, syndrome rerank, formula recall, polarity assist, M05 authoring) | **`deepseek-flash`** via `CONTROLLED_TERMINOLOGY_MODEL` | **Cross-provider since 2026-09-20.** These never needed strict JSON Schema, and DeepSeek decodes 2–5× faster. Same-machine, same-window A/B on real prompts: terminology 6673→1354 ms, syndrome rerank 5549→984 ms, M05 authoring 9587→4163 ms; 154–215 tok/s vs 8–61. Clinical fields identical. **Terminology normalization makes one call** (owner 2026-09-20): it used to send the byte-identical prompt twice at temperature 0 and take agreement — a second draw of the same lottery at double the cost. Syndrome rerank is **not** idle work: on the 300 TCMEval-SDT cases it changed the top-8 syndrome hypotheses in 237, the formula top-5 set in 103 and the top-1 formula in 32 (2026-09-25), so it stays. Polarity assist caches a settled answer (including an explicit "none") so M04 doesn't re-ask what M03 already asked; an unavailable/timeout result is never cached. Terminology still enforces closed-set IDs, the confidence floor and abstention (`validatedClosedSetDecision`); mappings remain suggestions pending clinician confirmation. `textModelConfigForModel` resolves endpoint+key **by model family**, so a DeepSeek model never rides the DashScope endpoint; a family that is not fully configured is **fail-closed** and each task falls back to its deterministic result. Rollback is one env var back to `qwen3.8-flash`, no rebuild. Note `health?strict=1` now probes DeepSeek too, so a DeepSeek outage marks the container unhealthy even though clinical generation is unaffected |
  | M03 strict fallback (both parallel halves) | `qwen3.8-flash` | Thinking disabled, strict JSON Schema. The provider schema also pins 8 clinically mandatory arrays to `minItems:1` (`requireGeneratedM03Content` in `model-response-format.ts`): without it strict decoding returned 主证候依据/病名与证候鉴别/病位/病性/子治法/待核实信息 empty in most runs while marking them `resolved` (paired replay 2026-09-19). `qwen3.7-flash` is **not** a rollback — it has no strict mode |
  | M03/M04 repair rounds | `qwen3.8-max` (M03); **M04 = `deepseek-flash` in production since 2026-09-27** | Code/compose/`.env.example` defaults stay `qwen3.8-max`; production sets `PRIMARY_PRESCRIBE_REPAIR_MODEL=deepseek-flash` in the release override `artifacts/tencent-release-20260927-dsrepair/`. Measured on the 65-case local A/B: candidate-patch repairs 3.7–5.3s instead of 18–27s, M04 p90 39–43s → 20s, non-dose fallbacks after repair 3–5 → 1, judged quality unchanged (3.00 vs 3.00/3.02). Rollback = point the override back to `20260926-cap8`, no rebuild. (With a Qwen first pass, the M04 transport fallback is `PRIMARY_PRESCRIBE_CONNECT_FALLBACK_MODEL` = max; with a DeepSeek first pass it is the strict fallback) |
  | Independent review | **removed 2026-09-16; leftovers swept 2026-09-25** | The M03/M04 second-model reviewer was deleted by owner decision: in production it was the same model as the generator at low reasoning effort (median 1.4 s), demanded repair 84% of the time, and withheld dose on candidates that passed every deterministic contract (15/35 M04 runs, `contractIssues=[]`), with no measurable benefit anywhere. The stubs, the prompt/parse modules, ~50 dead branches, the page's 「临床复核状态」 line and the M04 prompt's 【辨证复核状态】 suffix are gone. `clinicalReview` in the signed payload is a constant `unavailable/not_configured` attestation (`clinicalReviewNotPerformedAttestation`) kept for contract compatibility. Don't add a second-model review back to fix clinical plausibility — safety floors live in the deterministic layer, plausibility is the doctor's call |
  | Clinical facts | `qwen3.8-max` extraction (+ structure / quote-grounding repair). **Review and adjudication phases removed 2026-09-25** (off since 2026-09-20) | Extractor tier chosen from full golden-baseline runs on 2026-09-19 (flash extraction missed spoken-language risks such as `advisory-low-temp-35-5`). Review was measured on 198 unique golden cases: extract-only vs extract+review differed on **zero** safety-gate inputs; it cost ~3.6 s per cold call, twice per patient. The result is `reviewStatus: "single_pass"`, and `clinicalFactsReviewSettled()` is the single predicate that the gate's emergency escalation, the screening-complete check, attestation signing, cache validation and the red-flags route all use — before it existed, "not reviewed" meant "not complete" and would have withheld dose from every case. `historical_or_stable_only` no longer changes any output (the case is treated as active); the parser also stopped accepting a model-written `reviewAgreement`, which had let a single pass certify its own downgrade. Attestation v9 — older browser snapshots are re-extracted |

  DeepSeek credentials (`OPENAI_API_KEY` + `OPENAI_BASE_URL`) are the DeepSeek family's endpoint for every `deepseek-*` stage variable above; `AI_TEXT_PROVIDER` stays `bailian-qwen`. Moving the clinical-facts phases to DeepSeek is **not** safe (2026-09-11: 35.5 ℃ low temperature released dose). `isApprovedTextModel` = qwen\* ∪ deepseek\*. The facts layer may add risk but can never erase or downgrade grounded risk. `reasoning_effort` / `thinking_enabled` remain per-stage controls, both defaulting OFF (reasoning-only streams are treated as errors).
- **GLM tongue vision is opt-*out*, and the two switches are not the same switch.** `glmVisionEnabled()` is `process.env.GLM_VISION_ENABLED !== "false"` — enabled by default, and `.env.example` / `docker-compose.yml` both pin `true` (a regression assertion enforces that). `GLM_API_KEY` does *not* gate the feature; a missing key means vision is still "required" but unconfigured, which fails `health?strict=1` (`tongue_vision_api_key_not_configured`) rather than quietly degrading. Only an explicit `GLM_VISION_ENABLED=false` rejects uploads and asks for manual entry. There is no silent fallback to the text model in any configuration. (Since 2026-12-04 the default provider is DeepSeek — see round 72; with it, the DeepSeek family key gates `configured`, and GLM_API_KEY only matters for the `glm` rollback.)
- **NDJSON contract (shared by every backend and the deterministic responses):** `{"content":"…"}\n` per chunk, terminated by `{"content":"[END]"}\n`; errors as `{"error":"…"}\n`. Anything you add to the pipeline must speak this exact contract — `markdownNdjsonResponse()` wraps deterministic Markdown into it.
- **Critical reasoning-only-stream gotcha:** if a stream returns only `reasoning_content` and no `content`, that's treated as an error ("模型仅返回推理过程"). This is why `model-health?check=1` verifies *final content*, not just reasoning — a provider that only streams reasoning will fail health and every stage.
- Timeouts are enforced per-stream: connect 90s / idle 60s / total 180s, with upstream `AbortController` cancellation and a 5s client heartbeat that keeps the UI alive during provider reasoning.
- Provider config lives in `src/lib/text-model.ts` via `AI_TEXT_PROVIDER` (`bailian-qwen` in `.env.example` and production; `openai-compatible` is the all-DeepSeek rollback) — read it with `getPrimaryTextModelConfig()`, or `textModelConfigForModel(model)` for a specific stage model.
- **M03/M04 have a whole-orchestration deadline on top of the per-stream timeouts** (`M03_ORCHESTRATION_DEADLINE_MS` / `M04_ORCHESTRATION_DEADLINE_MS` in `diagnosis-api.ts`, both default to **180s** as of 2026-08-28 (`d9ee8d4` raised the M04 code default from 120s to match what production had been running; clamped 60–180s, and a recorded M03 run already spends ~88s of its budget). Blowing the deadline — or re-injecting the same repair prompt twice (fixpoint) — finalizes into the existing signature-limited / non-dose contract instead of burning unbounded repair rounds. If you add a repair round, it must respect the deadline and be fixpoint-detectable. **M04 repairs are candidate-scoped since 2026-09-20:** when the rejection reason and every T1 finding in the same batch sit inside `candidate` (herbs, composition, dose, emperor, pairing, decoction), the repair asks only for `{candidate}` (`m04_candidate_patch` schema) and the server splices it back onto the previous raw proposal; patent/western medicines, modifications and non-pharma sections are kept byte-for-byte. Any T1 finding outside `candidate` still triggers a full rewrite. All production repair triggers observed so far were candidate-scoped.

- **Latency & knowledge-layer changes (2026-09-27).** A production API-flow chain (collect → question → diagnose → prescribe → assess) measured M02 10.3s / M03 17.2s / M04 16.5s / M05 5.5s. Telemetry showed the model calls themselves were already fast; the time went to serial pre-model work. What changed:
  - **M02 facts ∥ question** (`question/route.ts`): M02 reads clinical facts only through `m02ClinicalFactsFootprint` (prompt `redFlagSemanticFacts` + grounded risk question). The question call starts on the fact-free case while `qwen3.8-max` extraction runs; if the extracted facts give the same footprint the speculative result is used byte-for-byte, otherwise it is discarded and regenerated. Any new M02 read of `clinicalFacts` must join that footprint.
  - **Caches + stage prefetch** (`evimed-guide.ts` fetch cache, `small-task-memo.server.ts`, planner cache in `medicine-candidate-planner.server.ts`, `stage-prefetch.server.ts`): M02 prefetches M03's EviMed / formula-recall / polarity / syndrome-rerank inputs; the diagnose route taps its final NDJSON (`tapFinalStageContent`) and prefetches M04's planner + EviMed with the documented M03→M04 handoff shape. Caches key on the actual request content, store successes only, and never bind a shared computation to one caller's abort signal. Kill switches: `CDSS_EVIDENCE_FETCH_CACHE`, `CDSS_SMALL_TASK_MEMO`.
  - **M04 external-evidence soft deadline** (`PRIMARY_PRESCRIBE_EXTERNAL_EVIDENCE_SOFT_DEADLINE_MS`, default 2000 from route start): EviMed often returned off-topic items for M04 (a gastritis case got dermatology consensus statements) and cost 2–3s beyond the planner leg.
  - **Evidence relevance + priority compaction** (`CDSS_EVIDENCE_RELEVANCE_FILTER`, `CDSS_EVIDENCE_PRIORITY_COMPACTION`): guide/literature items that share no governed clinical-problem concept with the case are dropped; over-budget evidence is trimmed by section (generic dose index first, then EviMed) instead of head-60%/tail-40%, which used to cut exactly the case-bound formula provenance and local patent-medicine candidates in the middle.
  - **DeepSeek strict tool calling** is used only as the **first retry** after an M03 half fails the schema check (then Qwen strict). Two paired replays showed DeepSeek's `strict` does not really constrain these large schemas (extra trailing `}`, `{"parameter":"…"}` wrappers, M04 nesting drift) and is 1.7–2.5s slower, so first passes stay on `json_object`. `test:model-structured-output` allows exactly one `tool_choice` (the forced `submit_<task>`; tools are never executed). Non-strict output whose only violations are unknown keys, or an out-of-range enum in one `patentAndWestern` item, is normalized instead of regenerated.
  - **Formula identity** (`tcm-formula-tier.ts`, `trustedModelFormulaIdentityNames`): only the common tier (official standard / classic catalog / ≥3 modern cases, 732 formulas) can be *locked* in M03; a formula the model names itself is kept if it is in that tier and passes the owner-approved exact therapy alignment (`formulaTherapyAlignedWithSigned`), even without a curated syndrome→formula relation. Trusted-only locks are **soft** in M04 (`lockedFormulaNamesIncludeModelTrustedOnly`: self-devising is accepted without a qwen3.8-max repair); relation-verified locks stay strict. M04 compilation and reverse lookup still use the full catalog. Switches: `CDSS_FORMULA_LOCK_TIER`, `CDSS_FORMULA_TRUST_MODEL`.
  - **Hedged overall pathogenesis is T2** (`overall_pathogenesis_hedged`); only a structurally empty one (`isStructurallyEmptyM03CoreText`) stays T1 `overall_pathogenesis_unstable`.
  - **Similar modern cases** (`modern-case-exemplars.server.ts`, data `tcm-modern-case-exemplars.json` built by `scripts/build-modern-case-exemplars.mjs`; the customer confirmed full copyright on 2026-09-27): deterministic BM25-style retrieval of 3 cases (no doses) into the M03 TCM half and M04. M04 must account for them in a top-level `referenceCaseUse` (adopted IDs or why none apply) — guided + accountable, never forced adoption, no extra model call. The key is telemetry-only: it is stripped before compile, and the candidate-patch base ignores it (an unknown top-level key used to push every repair onto a 41s full rewrite). Switches: `CDSS_SIMILAR_CASES`, `CDSS_SIMILAR_CASES_MODE`; evaluation-only exclusion hook `CDSS_SIMILAR_CASES_EXCLUDE_FILE` (never set in production).
  - **M04 → M05 prefetch + gzip request bodies (aa6692e).** The M04 route taps its final stream and runs `prefetchAssessFollowupFromSignedPrescribe`, which mirrors the assess route step for step up to `authorFollowupForCase` (facts backstop → gate → selected candidate → the three local risk sections) and writes only the authoring cache (`CDSS_M05_PREFETCH=false` disables it). If the shapes diverge, the only effect is a cache miss; `test:m05-prefetch-request-compression` pins that both the frontend shape and the direct-API shape hit the cache, including a 十八反 case where the local risk section rewrites the first review timing. `readJsonBodyWithLimit` accepts `Content-Encoding: gzip|deflate`, caps both decompressed and transferred bytes, returns 415 for unknown encodings, and the browser gzips bodies of 16K+ chars. Why: M05 bodies are 140–180KB and uploads to the production host run at ~38KB/s from outside, so the client-side M05 was twice the server-side one. Production on the same link: M05 7.8–8.6s → 3.8–5.2s immediate / 3.1–4.1s immediate+gzip / 0.7–1.3s when M05 is called a few seconds after M04. Splitting the authoring call into two parallel calls was measured and **rejected**: it saved only ~0.7s (3.5 → 2.8s), because the timeline half alone takes ~2.8s.
  - **Signed reasoning keeps its keys through the PHI sanitizer (5c6d225).** `sanitizeCaseStateForModel` used to run reasoningDiagnose/Prescribe/V2 through the generic unknown-object scrubber, which drops every key matching `/name/i`. The M04 prompt is built from that sanitized state, so `recommendedFormulaNames`/`tcmDiseaseName` never reached the model: the "服务端方剂目录编译基准" section always said "M03 未锁定命名方", the model wrote a self-devised formula, and the contract then rejected it against the real lock (`formula_reference_declassified`, 14 of 64 M04 first passes in the base run, 11 of them purely this). Signed reasoning now keeps schema keys and every string value is still scrubbed. **Prompt tests must build from the sanitized seam the route uses**; the old ones fed the raw state and never saw this.
  - **Facts quote grounding (10b7aa6, 1876fc5).** `clinicalEventTemporalScopeAt(…, { groundingQuote: true })` is used only by the facts quote check. The quote's own current/recent-onset cues count ("近两天来", "N天/周前…出现"), but historical anchors are searched only before the quote, because quote words can contain them literally (晕过去了 ⊃ 过去). The safety gate does not pass the option: widening the gate's own temporal rule changed 255 of 27,329 corpus sentences, e.g. "6个月前发热41℃" became an emergency. That is a separate safety decision. "半月/半个月前…出现" counts like weeks. **Distributed negation (9/28):** for a record "否认A、B、C" the model quotes "否认C", which is not verbatim, so every such case paid a 5–6s grounding repair (all 4 production facts repairs after the 72044a9 deploy). `groundClinicalFacts` rewrites a *negative* finding's quote to the verbatim span "否认A、B、C" when the item sits in a list led by the same negation, with only 、及和或与 between and only a closed set of subject/time words (患者, 病程中, 近日…) before the head. Negative findings never reach the gate's risk categories. This is a morphological-guard exception to the open-language freeze. Replaying 428 recorded first passes: repair triggers 31 → 29, one gate-category change (the half-month case, equal to what its repair round produced). The remaining triggers are real history, imaging-report text and model typos in quotes (mmHp). CMB-Clin's "病史摘要" heading reads as a historical anchor in the shared rule, but only that dataset uses it, so the rule was left alone.
  - **M04 JSON failures (10b7aa6).** `removePrematureRootClosers` drops an extra closer that ends the root early before `,"key"` (the only syntax-error shape observed); keys the repair pushes to the root are reported as misnesting, never stripped. Other content violations race a same-model redraw at temperature 0.3 against the Qwen strict fallback (`CDSS_M04_SAME_MODEL_REDRAW=false` restores fallback-only).
  - **M05 from the M04 draft (b9aae2f).** The first-pass M04 stream reports its `candidate` object once it closes (median 49% of the output), and `prefetchAssessFollowupFromDraftCandidate` fills the authoring cache through the same assess pipeline, deriving the follow-up node with the server's own function. A draft that differs from the final prescription is only a cache miss (`CDSS_M05_DRAFT_PREFETCH=false`). The draft first goes through the compiler's own normalization (`normalizeM04DraftCandidate`: 炒白扁豆→白扁豆, 山栀→栀子, 橘皮→陈皮, dose count/course), because 16 of 21 local misses differed only there (3932d4e; hit rate 44/65 → 61/65). Production, M05 called right after M04: 0.6–2.0s, median 0.9s (was 3.1–4.1s).
  - **Evidence queries from signed M03 topics (b9aae2f).** M04/M05 evidence fans out short queries (Western diagnosis, TCM disease + syndrome, formula/therapy), and **the first query whose results survive the case relevance filter wins**; the narrative query stays last. Narrative queries drop dates, years and age/sex openers. 65-case replay with an LLM relevance judge: irrelevant injected titles 60% → 31%, cases with ≥1 relevant item 13 → 30 (`CDSS_EVIDENCE_TOPIC_QUERIES=false`).
  - **原典出处 from a compact index (b9aae2f).** Production never read the classic corpora: webpack rewrites `new URL(…, import.meta.url)`, and the 347MB tcmoc corpus would not fit the container anyway. `npm run build:classic-evidence-index` derives `tcm-classic-evidence-formula-index.json`. It keeps the top 24 per formula plus cross-titled sections, with dose-isolated excerpts, using the runtime's own gate and sort key. The runtime reads it via `process.cwd()`, and the raw `.jsonl` are excluded from the image. It is identical to the full scan on 2,397 single and paired queries; `/api/diagnosis/health` reports `classicEvidence`.
  - **Formula functions (c2bd6e4, bd6a319).** Before this, 545 of 2,969 catalog formulas had `functions`. Now `tcm-formula-textbook-functions.json` (from the 《方剂学》 textbook in 中医补充数据/灵丹GitHub/TCM Educational Materials.txt) and `tcm-formula-curated-functions.source.json` (54 common-tier formulas checked online, with URLs) fill empty entries, only when source book or ≥60% composition proves it is the same formula. The lockable tier went 543 → 705 of 732. Therapy alignment accepts the same controlled method or an ancestor/descendant in GB/T 16751.3 numbering (ancestor ≥3 levels; siblings like 补气/补血 do not count). Supplementary functions are **positive evidence only**, because the vocabulary matches whole terms and textbook phrasing often extracts nothing. Result: 完带汤 is kept, 导赤散 for 阳黄 is still dropped.
  - **Answer-time warm-up (d351d70).** The page builds the post-answer case with `buildQuestionAnswerSubmission` (the same function handleSubmit uses), and after a 1.2s pause posts it to `red-flags?prefetch=diagnose`. Facts (cached by record-text fingerprint, with in-flight joining) and the M03 pre-model inputs are warm by the time the doctor submits. The warm-up is not tied to the run abort scope; aborting it would cancel the server-side extraction.
  - **M05 follow-up is written to the patient (9/28, customer feedback).** Section names and fields are unchanged, but every section of 「随访管理方案」 now speaks to the patient:
    - first review is `patientFacingFirstReview` («请在服完7剂药后（约7天后）复诊…», same source as timeline row 1);
    - the worsening plan says to come back and not change medicines on your own, then lists emergency signs;
    - the six-dimension questions and the template timeline are in plain language.
    - The model now writes `urgentSigns` (case-specific emergency signs); with fewer than 2, a generic set is used.
    - Authoring rejects record-status sentences (`isRecordCompletenessStatement`) and internal workflow words («候选方案/审方/复评/采纳/辨证/阳性», a new group in `tcm-patient-instruction-prohibitions.source.json`, also applied to M04 precautions).
    - **Why the page and HIS used to differ:** `sanitizeUngroundedRedFlagNegations` ran over the assess follow-up, turning «有无新出现发热» into «病历已记录否认发热». Now it only touches the post-prescription risk text.
    - The sanitizer shields prospective clauses from the conditional word to the end of the sentence (`PROSPECTIVE_CLINICAL_SENTENCE`). It does not shield the whole sentence, because it also runs on the visible M03/M04 text: «患者否认便血、黑便，如出现…» still gets its first half corrected.
  - **Home acupoint care and exercise (9/28, customer decisions: source = the 2013 technical specification, moxibustion included, HIS field added, exercise as its own section).**
    - `nonPharma.acupointCare` is compiled server-side in `applyTcmTreatmentCapabilityPriority` → `home-acupoint-care.server.ts` from `tcm-home-acupoint-care.source.json`. That file holds the original text of 《老年人/0～36个月儿童中医药健康管理服务技术规范》.
    - **Selection:** signed M03 nature (controlled `tcm-nature-lexicon`) maps to a constitution, deficiency first (阳虚 > 阴虚 > 气虚), then 湿热 > 血瘀 > 气滞 > 痰湿. 痰热 and external/acute natures (风/暑/毒/动风/气脱) map to nothing.
    - **Contraindications reuse the project-level rules:** acupressure as `tuina`, moxibustion as `moxibustion`, plus a burn-risk check (糖尿病/感觉减退/T≥37.3).
    - **Nothing is output for:** red flags, `non_dose_only`/`blocked` (limited_dose still gets it: it is mostly undocumented pregnancy/medication detail), pregnancy positive/possible, age 3–17 or under 6 months.
    - **Women aged 10–59 with unrecorded pregnancy status:** contraindicated points, abdominal/lumbosacral points and moxibustion are dropped.
    - **Review gate:** every entry is `pending_clinician_review` and is not applied by default. `CDSS_HOME_ACUPOINT_CARE=include_pending` enables it; `=off` disables it. **Production runs `include_pending` since 2026-09-28 (user decision, before clinician sign-off)**, set in the dsrepair release override on the host (backup `production.override.yml.pre-acupoint-20260928`).
    - **Exercise:** `nonPharma.exercise` is model-authored and optional; the M04 prompt now asks for four care sections, and `lifestyle` holds only 起居/睡眠. It sits under exam-claim sanitization, since a new narrative field may not join the frozen naked list.
    - **HIS:** `healthGuidance` gains `exercise` and `acupointCare`.
    - **Existing defect fixed on the way:** the project-level pregnancy check read only affirmed sentences, so «可能怀孕» was filtered out and acupuncture/moxibustion cards were still recommended. It now reads the raw text (`treatmentPregnancyText`); the state layer handles «否认妊娠» itself.
  - **Dose bounds are the pharmacopoeia only (9/28).** `getTcmHerbDoseLimit` used to intersect the ChP range with `curatedDose`, called "clinic/dispensing range" in the code. It is actually `tcm_curated_llm_candidates_20260626`: 99 LLM-generated rows, every basis «待人工复核», never reviewed, and nothing institutional. The stated reason was avoiding warnings from the downstream audit, which was removed on 9/25.
    - **Effect:** 23 ranges were narrowed, and 杜仲 10, 板蓝根 15 and 川贝母 3 collapsed to a single value while the basis still read 药典.
    - **Side effect:** the combined basis kept those 95 herbs out of the 9/26 ordinary-herb cap/annotate path (`ordinaryHistoricalDoseDeviation` requires the single ChP basis), so every deviation became a T1 repair round.
    - **Measured:** 4 of 7 local dose repairs were ChP-legal doses (北沙参 12g, 牛膝 6g), and all 7 needed no repair after the fix. In the 65-case arm, repair prompts went 7 → 4 and dose repairs 2 → 0.
    - **Unchanged:** `curatedDose` still supplies decoction and risk annotations. 天南星 (no internal ChP dose) now has no bound and is clinician-dosed.
    - **Still unreviewed but labelled honestly:** 五灵脂, 神曲, 藜芦, 败酱草 and 龙骨 fall back to the «高置信中药饮片剂量校准层» route rows.
  - **Measured and rejected (9/28).** ① Speculative M03 before facts: after answers, EviMed/recall/polarity/rerank are cold too (~3s, in parallel with facts ~4s), so the gain is ~1s; it would also need facts removed from the prompt and a quality re-run. ② Prompt diet (M03 herb-rule section 23% of the TCM prompt, M04 dictionaries, alternatives when locked): no latency change (decode-bound); safety concerns 8 → 13 and 方切合病例 36 → 33 over 65 cases; reverted (1d62ad5).

- **9.24/9.27 customer medical-evaluation remediation (2026-09-29, `docs/甲方测评整改方案-9.24与9.27医学测评-20260929.md` §6).** The root causes were measured, not read off the code, and most were server-side:
  - **Formula analysis (方义方解) was discarded 9/9 by the server, not written badly by the model.** The old grounding check scanned 2–4 char windows, so substrings of the candidate's own herb names (杏仁 in 苦杏仁, 地黄, 枣仁, 屏风 in 玉屏风散) counted as foreign herbs. `formula-analysis-review.ts` does longest-match mentions with identity normalization and deletes **only the clause naming a truly foreign herb**; the template fallback is only for placeholder / repeated (12-char window ≥3) / <60% herb coverage. Owner doctrine: a foreign herb in a real rationale is a correction, never a hard block that swaps in stitched template text.
  - **Same case only once (`stage-result-coalescing.server.ts`, wired into `diagnose`/`prescribe`).** Fingerprint = tenant + stage + case content minus the stage's own outputs; in-flight requests join, finished ones replay for 30 min, and the compute is decoupled from the caller's connection (the HIS cancels at 30 s, so "饮片暂未生成" retried from zero forever). `x-cdss-regenerate: 1` / `?regenerate=1` bypasses; degraded/interrupted results are never cached; response header `x-cdss-stage-result: joined|reused` (absent on the originating request). **Default ON only when `NODE_ENV=production`** (tests and dev re-run the same input against swapped stubs); `CDSS_STAGE_RESULT_REUSE=true|false` overrides. The 65-case A/B runs in dev, so it does not exercise this.
  - **Named-formula sufficiency loop.** `namedFormulaPositiveSufficiencyIssue` is skipped for an already-declassified self-devised candidate and the M04 repair loop skips that reason code (before: 4 consecutive 0-herb runs for one case).
  - **Treatment principles** are asked as a concrete principle first (虚则补之 / 实则泻之 …) with 总纲 only as a supplement; `treatmentPrincipleIsGenericOnly` + `concreteTreatmentPrincipleFromSignedNature` are the deterministic floor. **Decoction method** uses the 方剂学 textbook profile for named formulas (`formula-decoction-profile.ts`, 233 formulas), otherwise the *primary* sub-therapy, not any keyword. **Formula naming** by composition is restricted to the common tier; self-devised formulas are labelled with a reference formula and its 出处; 5 catalog 出处 errors are corrected through `FORMULA_STANDARD_SOURCE_CORRECTIONS` in `build-tcm-governance-tables.py`.
  - **Non-drug treatment "教材方案"** (`tcm-nondrug-textbook-plan.server.ts`, data generated by `build-tcm-nondrug-textbook-protocols.py` from the 十三五 textbooks with book+line; `CDSS_NONDRUG_TEXTBOOK_PLANS=false` disables). Syndrome match needs ≥1 shared non-generic 2-gram with the current facts; recipes are limited to the 药食同源 catalog + common foods; point-free projects (食疗/导引/情志) never say "取穴". Awaiting 中医师 sign-off, like the rest of the catalog.
  - **Also**: history reconciliation (`record-history-consistency.ts`: no "过敏史未提及" against a recorded allergy), TCM disease-name differentials normalized through GB/T 15657 + a textbook crosswalk, `symptomPathogenesis` for modifications, and a latent bug — `m04KnowledgeShortlistFromPrompt`'s START marker must include the full-width "（" or a prompt reference earlier than the real header makes the slice miss it.
  - **A/B (65 cases, dev mode, 9656d7f vs d1d3b4d):** no detectable change in diagnosis / syndrome / formula fit / acceptability (paired sign test p=1.0 gold, 0.58 blind), latency unchanged, 0 dose violations. The LLM judge's "safety concern" count moved 2→8/40, but its range over every earlier arm is 2–8/40 (same-config base/base2 = 5 and 7) — noise, recorded, not acted on.

- **Round 2 of the same evaluation (2026-09-29, `docs/甲方测评整改方案-…-20260929.md` §7).** Owner direction: no 中医师/药师 is available to sign anything, so every "pending clinician review" / placeholder was replaced by web/original-text verification (Sonnet sub-agents; every quote machine-checked; material in `~/runlogs/eval924/research2/`), and model-authored content is kept instead of gated. What now exists and what it must not become:
  - **Verified herb-function dictionary** (`src/data/tcm-herb-verified-functions.json`, built by `scripts/build-herb-verified-functions.py`, ~300 herbs). It **removes** clauses proven wrong (炙甘草 carrying 生甘草's 清热解毒) and feeds the 方义 column when the KB has nothing aligned with the therapy. It must **not** append high-impact directions to `getTcmHerbFunctionText`: that text also drives 君药/配伍面 admission, and adding one true 「凉血消痈」 to 丹参 made it ineligible as 活血 chief herb (`test:herb-breadth-surface`). Additions live only in the display path (`verifiedHerbFunctionAdditions`). Only the 使 role phrase is used as a fallback; 佐 phrases are formula-specific.
  - **Finalize keeps a reasonable model-written 方义** (`herbFunctionMatchesKnowledge(…, lenient=true)`: marketing words, unsupported high-impact directions and toxic herbs without a toxicity mention are still rejected). The HIS write-back path (`trustedWorkbenchEdit`) uses the same lenient form, otherwise finalize-accepted text is rejected at export by the strict form.
  - **Catalog corrections go through the collation channel** (`tcm-formula-catalog-collation.source.json`, ref `ADJ-WEB-20260929`, rows generated from the research parts; 国家《古代经典名方目录》 source columns are deliberately left alone). Changing a catalog `source` also changes the join key of `tcm-formula-name-composition-adjudications.source.json` (name, source) — re-key those rows or doctor-restored entries silently drop out of the catalog.
  - **Non-dose page structured copy**: `<!-- CDSS_NON_DOSE_CANDIDATE_JSON:{…} -->` (one comment; JSON `-<>` escaped) — herbs/roles/functions/方义/`reasonCode`/`doseWithheldReasons`, no dose, `adoptable:false`. The internal-tag scrubber erases camelCase keys, so `scrubInternalVocabularyFromVisibleText` passes the block through verbatim. Inventory never gates herbs; red flag / child / pregnancy-lactation are the dose-authorization boundaries and remain owner decisions (child dosing is still withheld: no verifiable pediatric rule).
  - **Ledgers**: textbook add-points, home acupoint care and lineage affinity are `approved`/`evidence_approved`; rejected lineage rows are `evidence_rejected` (zero effect). Home acupoint care is on by default now.
  - **PHI scrubber vs. clinical lexemes** (root cause of "no herbs" for elderly/male-genital cases): `scrubRelationPrefixedName` / `scrubSubjectPrefixedName` now consult the governed clinical-lexeme set (`phi-clinical-lexemes.json`, built from `phi-clinical-lexical-grammar.source.json`); "患者高龄，…" used to become "患者[姓名已脱敏]，…", the M04 model copied the rewritten pathogenesis and the server compared it with the signed M03 → `pathogenesis_drift` (T1) → candidate withdrawn. Any new surname-initial clinical word that shows up rewritten goes into the grammar source as a finite closed group, with the privacy counter-controls in `test:eval924-round2` (surname × given-name × sentence-pattern must still be redacted) and a before/after corpus replay.
  - **DeepSeek JSON defects**: `repairMismatchedClosers` (a `]` written as `}`; syntax only, ≤3 replacements, still schema-checked) — the case behind production 0059's 47–85 s M04 (same-model redraw repeats the mistake, then the 34 s Qwen fallback). `strictToolFinishReason` maps the forced tool call's `tool_calls` to `stop`, otherwise an *accepted* tool retry is rejected by the terminal-state gate and M03 becomes the limited placeholder result.
  - **M04 repair-start cutoff** (`M04_REPAIR_START_CUTOFF_MS`, default 20 s): no new *repair* round after 20 s (delivered as repair-exhausted). The strict-fallback/same-model-redraw race is the only way to get output when the first pass failed, so it is not cut.

### Deterministic safety is the load-bearing layer — `src/lib/diagnosis-safety.ts`

The model never decides safety. Stage routes call `withSafetyGate(caseState)` first; the gate deterministically parses vitals (BP/T/P/R/SpO2 with critical thresholds) and text for red flags and sets `allowDiagnosis` / `allowDosePrescription`.

**Disposition doctrine (owner decision 2026-08-01): detection never blocks.** There is one disposition (the `CDSS_GATE_DISPOSITION` switch and its `block` rollback mode were removed 2026-09-25): red flags / completeness / encounter-scope hits still run and are fully surfaced, but the routes proceed to full M03/M04 generation with a deterministic safety-advisory banner (`<!-- CDSS_SAFETY_ADVISORY -->`, built server-side from the gate result) prepended to the visible output. Same doctrine at the last mile of M03/M04 contracts: after repair exhaustion, quality-class findings become annotations (`m04-repair-policy.ts` is the single authority), and a non-dose/blank page is only allowed when there is genuinely nothing to show (no chief complaint, no signed M03, truncated output with no salvageable candidate). **剂量一致化（用户 2026-10-26 决定 D4，第二十三轮）**：红旗与妊娠/哺乳/抗凝/器官等独立边界都照常给剂量——红旗为 `limited_dose` + `formalAdoption=blocked`（急诊放行前不可采纳），独立边界为 `limited_dose` + 医生确认；风险由置顶横幅、开方核对逐味剔除或标注、采纳门槛与复诊首句（当天急诊 / 对应评估通道）表达。只有剂量算不出时才给非剂量页（只写「患儿」判不出年龄段、年龄记录冲突、M03 有限结果；缺主诉 `blocked`）。回退：`CDSS_DOSE_CONSISTENCY=false` 回到旧口径（2026-08-15 起的两根轴：`CDSS_REDFLAG_DOSE_AUTHORIZATION` 默认 `withhold`、独立硬边界一律不给剂量）；显式设了 `CDSS_REDFLAG_DOSE_AUTHORIZATION` 时红旗以它为准。`test:redflag-dose-authorization` 新旧两种口径都钉。 Per-herb hard rules (pharmacopoeia dose bounds, 十八反十九畏 as repair drivers, regulatory herb exclusion from auto-dose (since round 23 such a herb is taken out singly when another 君 remains), PHI sanitization) are unchanged — except that since 2026-09-26 the M04 compiler caps an *ordinary* herb (identity resolved, non-toxic, not clinician-dosed, single 药典2020 source) above its pharmacopoeia ceiling at the ceiling and states the original dose in `verificationReasons` (`m04-proposal-compiler.ts`); below-floor doses are left alone (children/elderly) and still annotated — "never block" governs disposition, not detection, and never silently treats "unknown" as "no risk".

- **Pediatric dosing is age-fraction, not withheld (owner 2026-09-30).** Under 18 used to withhold dose outright ("no verifiable child rule"). Now `src/lib/pediatric-dose-rule.ts` (data: `src/data/tcm-pediatric-dose-rule.source.json`, with the textbook quotes) computes the stage **once** and the gate, the M04 contract, the compiler, the delivery advisory and the HIS scheme all read it: 新生儿 1/6、乳婴儿 1/3、幼儿 1/2、学龄前(3–7)按幼儿 1/2、学龄期(7–12) 2/3、12–17 岁 1；per-herb ceiling = 药典成人上限 × fraction, floored to 0.5 g, **no lower bound**; 麻黄/附子/细辛/乌头/大黄/巴豆/芒硝 ≤ 2/3 at every stage; prohibited/caution herb lists; decoction volume by stage (50/100/150/200/250, ≥12 y as adult). The two 十三五 textbooks (《中药学》1/6,1/3,1/2,2/3 vs 《中医儿科学》 wider) disagree; the more conservative one is used, and 12–17 → 2/3 instead of 1 is a one-number change in the JSON. "患儿" alone (no age, no stage word) still withholds: `pediatric_age_unknown`. Pitfalls found by live replay, all pinned in `test:pediatric-dose-rule` / `test:pediatric-vitals`: ① `PrescriptionPermission.reasons` is the "正式采纳前需确认" list, so **never put explanatory text in it** (the fraction summary lives in `pediatricDose`); ② adult vital-sign lines flagged every healthy neonate (RR 40) — under 12 y the red-flag/recheck lines are age-banded (`tcm-pediatric-vital-reference.source.json`, only ever loosening the false-positive direction; low-end and 体温/血氧/高血压 untouched); ③ age conflict compares numbers (`8个月` = 0.6667 岁), not literals; ④ 「母乳喂养」in an infant record is the infant's feeding, not maternal lactation (`stripInfantFeedingPhrases`, <10 y, same bound as `pregnancyScreenRequired`; explicit pregnancy statements still lock dose). Web search budget ran out mid-work: the PALS 220/180 and hypotension lines were confirmed by page fetch, the 中医儿科学 age table was not re-fetched.
- Always run `sanitizeCaseStateForModel` / `sanitizeFreeTextForModel` before sending case data to a model.
- Clinical facts use a status vocabulary (`positive/possible/negative/historical/unknown`) in `src/lib/clinical-state.ts`. **Do not treat "未提及/unknown" as negative** — generic "过敏史/用药史未提及" pollution is an explicitly tested false-positive class in the regression suite. When you fix one such false positive, extend coverage to the whole class, not just the one case.
- **Completeness** is deterministic and no model scores it: `deriveOperationalCompleteness` (`diagnosis-safety.ts`) scores the current record and `determineCompletenessLevel` (`diagnosis-types.ts`, the single copy) grades it — C requires `redFlag≥0.7` and other dims `≥0.6` (redFlag has the higher bar); any dim `<0.3` ⇒ A; else B. M02's emitted `completeness` object is written by the question route from that same function (since 2026-09-25; before, the M02 model self-scored it). Only level C proceeds to full diagnosis/prescription.
- **Semantic clinical-facts backstop (`src/lib/clinical-facts.ts` + `clinical-facts-runtime.ts`):** an **additive-only** model-derived layer that supplements spoken-language red flags / follow-up clues; **on by default** (disable with `CDSS_CLINICAL_FACTS_BACKSTOP=false`). It may only *add* urgent advisories — never cancel a deterministic positive red flag or a critical vital. `additiveRedFlagsFromFacts` / `priorityEvaluationItemsFromFacts` feed the gate; schema-invalid entries are isolated so a fabricated item cannot erase a valid one in the same output.
- **Client orchestration** lives in `src/lib/diagnosis-engine.ts` (browser localStorage case persistence keyed `diagnosis_case_*`, stream consume with its own idle/total timeouts + `AbortController`) consumed by `DiagnosisClient.tsx`. It is client-side flow glue, not a server pipeline — the server routes stay thin.

### Knowledge base — `src/lib/tcm-knowledge.ts` + `src/data/tcm-knowledge.json`

The 48k-line JSON is a **generated build artifact** — do not hand-edit it. `scripts/build-tcm-knowledge.mjs` compiles it from CSV/JSON sources in a **sibling `合理用药` repo** (`../../合理用药/…`, overridable via `RXAI_DATA_ROOT` / `RXAI_RELEASE_ROOT`); without those sources the rebuild can't run. It carries dose limits, 十八反十九畏 incompatibilities, special-population rules, decoction methods, herb-risk categories, patent-medicine & western-interaction rules, and HIS alias/spec mappings. It is also the **post-prescription safety authority**: dose bounds and 十八反十九畏 are enforced by the deterministic layer (`diagnosis-safety.ts`, `local-prescription-checks.ts`). The Lingxi external audit that used to sit on top was removed on 2026-09-25 (owner: it will never be enabled; production had it off anyway — every M05 logged `audit_rxaudit_disabled`).

**Dose layers (2026-09-28).** `getTcmHerbDoseLimit` order: 药典 dose entry → 药典 decoction route entry → `tcm-herb-nonpharmacopoeia-dose.source.json` (`sourceType: "reference"`, 17 non-ChP herbs, ≥2 web-verified sources each, 煎服 only, ChP always wins). The upstream 「高置信中药饮片剂量校准层」 rows (hand-typed `_CURATED_LIMITS`, no per-row sources; powder doses written as decoction doses) are **stripped at load in `tcm-knowledge.ts`** — the generator cannot be rerun because its `tcm_curated_llm_candidates_20260626.json` input is gone. Clinician-dose herbs are still exempt from contract repairs, but `compileHerbVerification` now compares them with the reference range: inside → "参考区间内（来源）", outside → annotated. Before, any dose showed 「已按标准区间完成规则校验」 (败酱草 45g). Identity: the index is NFKC-keyed like the input, so the 8 ChP names with full-width brackets (延胡索（元胡）, 土鳖虫（䗪虫）…) resolve to themselves; 败酱 → 败酱草 (was 小蓟).

### Lineage (流派) — `tcm-lineages.ts`, `tcm-formula-lineage-affinity.ts` (2026-10-12)

Seven cards (`unrestricted` + six schools; 脾胃〔东垣〕 was restored on 2026-12-05). A lineage reaches the output through the four channels below, and since round 73 through a fifth: the lineage entry library (each school's original texts as verified entries, picked per case; see "12/5 round 73"). The four older channels:
- card text in the M03/M04 prompts — weak; the 9/27 measurement showed passive prompt knowledge is barely used;
- three M02 strategy lists (`inquiryFocus` / `syndromeAnchors` / `contraindicationBoundaries`). The strategy `templates` have **no runtime consumer**;
- the model-written `lineageAdaptation`;
- a capped **+2 display-order bonus** inside one positive-sufficiency × dose-compilable stratum. This never takes part in admission, locking or dose.

**What changed on 10/12, and the ratchets that hold it:**
- **Cards.** The school cards were rewritten field by field from local originals (`中医补充数据/TCM-Ancient-Books-master`, byte-identical to github.com/xiaopangxia/TCM-Ancient-Books) and web textbooks. Before, the 扶阳 card's four representative formulas were all 仲景/宋 formulas, and only one of 丹溪's four was a 丹溪 formula. `src/data/tcm-lineage-card-evidence.source.json` holds every field's value and sources. `test:lineage-governance` pins card text == evidence value, representative formulas in the catalog and never a 「A合B」 form, and reviewer metadata saying 「无执业医师签字」. The old fictitious 2026-07-12 reviewer roles are gone.
- **Two attribution paths.**
  - The **source-book rule** (`bookRules` × `formulaAdjudications`) can give a formula only one lineage, so 扶阳 had **0** rankable formulas.
  - **`schoolUsage`** rows bind a catalog (name, source) pair to a lineage, with a quote from that school's original text. A formula can therefore belong to several lineages; 四逆汤 is both 经方 and 扶阳.
  - `test:lineage-affinity` has a coverage floor per lineage: 经方 120 / 温病 37 / 丹溪 8 / 温补 29 / 扶阳 5 common-tier formulas.
- **Catalog source class.** 68 仲景 formulas plus 景岳 新方 and 封髓丹 had a later anthology as their source (《绛雪园古方选注》《医方考》《古今名医方论》…). That emptied the 经方/扶阳 attribution and put wrong 出处 into HIS. They were restored through the collation channel (`ADJ-WEB-20261012-JINGFANG`), and keyed side tables were re-keyed. 50 missing internal-use 伤寒/金匮 formulas and 5 school-own formulas (潜阳丹…, 壮原汤) were added.
- **Catalog ratchets.** `tcm-jingfang-canonical.source.json` (113 + 184 formulas) backs `test:kb-gap-ratchets` 7.x: same name + same composition ⇒ the source must be the original book, and no original internal-use formula may go missing except a listed set. Rewrite `indications` **replace** the existing ones (build line ~1944), so keep the old ones when adding a school's documented uses.

### Customer inventory & medicine sources — `drug-inventory.server.ts`, `medicine-candidate-planner.server.ts`

Owner requirement 2026-09-28: inventory is only a reference; never error when a clinic has no herbs; recommend in-stock drugs first, then our own KB / EviMed / model-proposed. Production then had 105 inventories, 100 of them herb-only.
- **Rank, never filter.** The planner used to drop patent/western drugs not in the clinic's inventory, which left herb-only clinics with no patent or western recommendations at all. Now in-stock items are ordered first and the rest are kept. Up to 5 in-stock drugs from outside the top 10 are added: case-relevant (score ≥3), from the OTC index or the new prescription index `local-patent-medicine-rx-index.json` (4,899 items, no injections, built by `build-local-patent-medicine-index.py --scope rx`). These use IDs `LOCAL-INST-5xx`, and their label records travel in `plan.evidenceContext`. Model-proposed patent drugs (`patentMedicines`) are offered **only when the local label search returns nothing** (prompt + enforced). On the 65-case arm, offering them on every case gave ~2 proposals per case, 70-72 of 82 unverifiable, and planner median 2.2 s → 2.9-4.6 s. Proposals are checked by name against all 8,807 local labels (same safety exclusions, label indication must cover the problem); EviMed only for names absent locally, capped at 1.5 s.
- **Per-kind `coverage`.** Each kind is `synced`, `declared_none` (declared via `kinds` with no items) or absent. An absent kind is **not** out of stock: its availability is `unknown`, labelled 库存外用药. `kinds` replaces only the declared kinds. An empty list without `kinds` returns 200 `unchanged` (the old behaviour was 400).
- **Name cleaning is for availability only** (`drug-inventory-names.ts`). It strips billing prefixes (（免）, Y/Z), spec suffixes, brackets, trailing codes, 片/段/粉, and same-herb processing prefixes (炒/焦/蜜/酒/醋/盐…). It never strips 制/煅/炭, and it never feeds identity, function, dose or 十八反. Tested on 55 real inventories: match rate went from 63% to 82%.
- **Labels 院内有货 / 缺货 / 库存外用药** are computed at render time and are never part of the signed payload. They appear in HIS (`herbAvailability[]`, `medicineAvailability[]`) and through `POST /api/drug-inventory/availability` (page chips).
- **Reads have a time budget.** Clinical reads are capped at 300 ms (`CDSS_DRUG_INVENTORY_READ_BUDGET_MS`); on timeout the request proceeds as "no inventory". Inventory older than 30 days is flagged stale (`CDSS_DRUG_INVENTORY_STALE_DAYS`).
- **Customer registry.** The quota clamp is 1..50,000 and production is set to 20,000. Before this change the quota was 100, the code hard-cap was 1,000, and a registry with more than 1,000 entries was rejected as a whole. On 2026-09-28, 1,821 of 1,926 clinics got 429. The registry is now parsed once per file identity and indexed; before, every request reparsed it, which took 67 ms at 20k entries.

**Catalog gap classes (2026-09-30, `test:kb-gap-ratchets`).** "One problem → one class": parse debris in herb names (剂量/用法文字、单字残片), chapter headings posing as formulas (`治…方`, ≥8 味 → quarantined: no name lock, no dose, not evidence), 出处 field holding an author/abbreviation/typo instead of a book, suffix-form 炮制 names losing their preparation after canonicalisation, and **alias chains that map herb A to herb B**. The last one is the dangerous one: `tcm-herb-identity-catalog.json` is generated from a local alias dataset and auto-resolved medium-confidence "同名异物" as `unique_source_backed` — 茵陈蒿→青蒿 (茵陈蒿汤's 君药 became another herb), 大附子→狼毒, 汉防己→北豆根, 沙参→银柴胡, 葵子→天葵子, and 关木通→木通 / 广防己→穿山龙 / 雷公藤→杠板归 (banned or very toxic herbs passing as ordinary ones). Fix is a row in `tcm-herb-identity-supplements.json` (it overrides the generated index; batch `ADJ-WEB-20260930-ALIAS`): correct target, or several candidates (`ambiguityGroup`, not auto-resolvable), or `canonicalName: null` + `autoResolvable:false` for banned/toxic names. A herb that becomes its own entity with no numeric dose must be registered in `tcm-herb-dose-clinician-policy.source.json` **by the raw name used in formulas** (the policy is keyed by raw ingredient name, not canonical), or every formula containing it silently loses `doseCompilationEligible`. Ratchets 6.x: hazard names never resolve to a herb without a `herbRisk` entry; a dose-bearing KB name is never remapped; formula links whose raw name contains another standard name but resolves elsewhere must be on a reviewed list.

### Output slimming — what the models no longer write (2026-10-12)

Latency is decode-bound: DeepSeek writes ~150–175 tok/s, while reading a 20k-token prompt costs 0.3–0.8 s. Each stage's time is therefore its output length, not its step count. (The question that started this was whether 锁定方 and 候选方案 duplicate each other. They do not: the formula lock is ~2% of the M03 TCM half.)

A field-by-field audit of 15 cases took everything the server already overwrites, derives or never shows out of the model's output, and capped the visible prose. The audit used the DeepSeek tokenizer and traced every field's consumers. The pin is `test:output-slimming`; the measurement harness is in `~/runlogs/fieldtok-20261012`.

**What changed in the provider schemas (`model-response-format.ts`).**
- M03 no longer asks for:
  - `recommendedFormulaNames` / `formulaSelectionMode` — `withDeterministicFormulaReferences` re-derives them from `recommendedFormulaDirection`, so that sentence is now the only lock input;
  - `deferredFormulaSelection`;
  - the citation lists, Western `coding`, and citation/url;
  - `overallTherapy` — copied from `overallMethod`;
  - chain `nodeId` / `pathogenesisType` / `biaoBen`, and `caseRelationship`;
  - axis `resolutionReason` — written by the server;
  - `subTherapies` — projected from the chain in `applyM03AdvisoryQualityBoundaries`;
  - `alternativeDirection`.
- **Habitual writes are tolerated.** The dropped names are in `SERVER_OWNED_FIELD_NAMES`, so a model that still writes them by habit does not push the half onto the 24 s strict fallback.
- **The one exception is `deferredFormulaSelection`.** It is stripped, and `mergeParallelM03Halves` drops it too. A model-written one made the system lock believe it had already acted.

**M04 envelope drift is now repaired before validation.** DeepSeek sometimes puts `patentAndWestern` / `modifications` / `nonPharma` inside `candidate`, or closes `nonPharma` early and leaves the care fields at the root. `checkNonStrictStructuredValue` now moves them back: the key names fix their place, and the compiler already did the same lift. It also drops only the offending `tcmTreatments` row on an out-of-range code. Before this, each such slip sent the whole proposal to the 10–30 s Qwen regeneration. In 113 local M04 first passes, 7 were one of these slips and 1 was unparseable JSON.

**What changed in M04.**
- **Herbs.** `targetKind` is inferred from `targetRef` in `normalizeHerb`, and null/false defaults are omitted.
- **Medicine rows.** They carry only `type`, `evidenceId`, `correspondingProblem` and `positioning`.
  - The label fields are completed from the record the model actually saw: `instruction-record-pool.ts` parses it from the M04 prompt in `callDiagnosisStream`.
  - Completed rows still pass `medicineEvidenceBindingValid` and the chart check.
- **Compiler-generated fields.** `applicable` and `notApplicable` are written by the compiler.
- **`referenceCaseUse`.** It keeps only `adoptedCaseIds`.

**What changed in the prompts.**
- The "不得删短" rule is gone.
- New caps:
  - differentials: 1–3 TCM disease, 1–3 TCM syndrome, ≤8 Western, must-not-miss directions first;
  - Western limitations ≤5, suggested checks and must-collect ≤6, candidate evidence ≤3 per side; the follow-up safety net is one or two sentences naming emergency signs;
  - uncertainties ≤3; symptom clusters ≤2; overall pathogenesis ≤100 字;
  - herb `function` 4–12 字; 方解 120–150 字 (it must still name most herbs);
  - precautions ≤5, unverified pregnancy/lactation, medication overlap and emergency signs first; one or two sentences per care section.
- **Precaution wording has to survive two existing server filters.** Emergency lines must be written as 「若出现……，须……」, because without the conditional word the ungrounded-negation sanitizer rewrites them into 「病历尚未确认…是否存在」. They must also avoid workflow words such as 「采纳」, because the patient-instruction prohibition table drops the whole line. Under the shorter caps the model wrote 「出现…须立即急诊」 and 「再决定是否采纳」; the pregnancy and emergency lines then disappeared in 2–3 of 15 cases.
- **Check list counts as well as lengths.** The Western `candidates` list silently fell from about three to one under the brevity rule; the 10/13 regression found it (see the next section).
- **Do not tighten the safety-bearing lists again without a blind comparison.** The first version capped them at 3–4 items. A blind judge then scored completeness 4.20 → 3.27: 10 of 15 cases were worse and none better. What went missing was red-flag differentials (spinal tumour, tuberculosis), pregnancy checks, emergency signs and medication overlap. Relaxing those lists cost ~200 tokens on the Western half, which is not on the critical path.
- `lineageAdaptation` is null when no school is chosen.
- M04 now receives `westernDiagnosis.primary.supportingFacts`. Its modification rule always told the model to read them, but they were never in its M03 block.
- **Enumerate enum values in the prompt.** The first draft described `positioning` as 「联用或替代定位」. The model wrote free text, and the non-strict check dropped 13/38 medicine rows. With the four values listed, it was back to 6/35 (before the change: 6/40).

**Measured (local, same environment, 15 cases, medians before → after).**

| | Output tokens | Model time |
|---|---|---|
| M03 TCM half | 2,303 → 1,160 | 15.1 → 6.9 s |
| M03 Western half | 1,558 → 947 | 10.4 → 6.3 s |
| M04 first pass | 2,310 → 1,027 | 13.9 → 6.3 s |

Herb-function grounding misses were unchanged (~2.1–2.2 per case), and 方义 was never replaced by the server fallback.

**Blind comparison of the final version against before** (15 cases, judged by a clinician-persona agent, arms randomized as X/Y): overall 3.53 → 3.73, completeness 3.87 → 3.80, concision 3.00 → 3.67, prescription 3.53 → 3.60, diagnosis 3.80 → 3.60. Preference: after 6, before 2, tie 7. The same unchanged outputs drifted ±0.15 between judging rounds, so treat any single-dimension difference under ~0.2 as noise. The judge material and scripts are in `~/runlogs/fieldtok-20261012` (`render.py`, `judge-scores-r*.json`; the X/Y keys are kept outside the judge directory).

M04 raw JSON now more often closes the root early: 0/48 syntax errors before the change, 9/34 in the last two arms. The existing closer repairs fix almost all of them, and a replay of the final prompts gave 0/30 regenerations, so this costs no time. Watch `non-strict structured output violates provider schema` for `m04_proposal` after deploy.

### Full regression after the slimming release (2026-10-13)

185 cases were run end to end on the deployed code (a53cd95) and compared with the pre-slimming build (1fca8ea, 100 cases): the customer's 10 test cases with their standard answers, 31 boundary scenarios (children, pregnancy, lactation, anticoagulant, red flags, sparse records, lineage, herb count), 21 cases rebuilt from the August feedback, 100 mixed cases with expected syndrome and formula, and a 30-case lineage / herb-count matrix. Harness and outputs: `~/runlogs/fullreg-20261013` (`chain.mjs`, `evaluate.mjs`, `scenarios.mjs`, `out/*`).

**What it found, and what now holds.**
- **Independent hard boundaries were skipped on incomplete records.** `derivePrescriptionPermission` returned `limited_dose` for "completeness below C and no question round answered" *before* it looked at pregnancy positive/possible, lactation, anticoagulants, a child of unknown age, or an unavailable semantic screen. The same record written more completely was correctly `non_dose_only`; M05 (`hardDoseSafetyBoundaryReasons`) said "不得采纳" about a prescription M04 had just dosed. A direct API caller that does not answer follow-ups always has `questionRounds = 0`. The boundaries are now evaluated first. `test:redflag-dose-authorization` §6 pins 5 boundaries × 2 completeness levels × 2 round counts plus four controls — every older fixture in that suite had `questionRounds: 1`.
- **"反复上腹痛1年，无呕血黑便" was an active-GI-bleeding red flag.** The qualifier rule (大量/反复/多次… + 16-character window + bleed term) judged negation only at the qualifier. Negation is now also judged at the bleed term; class fixture `gi-bleed-qualifier-negated-term.json`. Corpus replay: 34,494 gate evaluations, 0 changed.
- **Western `candidates` had fallen to one.** After slimming 64% of cases listed a single candidate (before: mostly three). The task text now asks for 2–3. When changing output caps, check list *counts*, not only token totals.
- **A drinking history sent M03 to the placeholder after 144 s.** "每日饮白酒3两" quoted into supporting facts counted as dose-level content (酒 is a herb name) → three qwen3.8-max repair rounds. A herb + quantity span that is verbatim in the record is a quote (`m03DoseLevelInstructionFindings(…, sourceText)`); regimen wording is still rejected.
- **Precautions without 若/如 were still rewritten** ("服药2周失眠心悸无改善，须复诊" → "病历已记录心悸、失眠阳性，须复诊"; 4 of 87). The prospective shield also starts at "服药/用药 + N天/剂/周" and at "出现/发生 X", but only when the same sentence carries a care directive (复诊/就医/停药…). A sentence that ends in such a directive and has no chart-assertion marker (患者/否认/病历…) is shielded as a whole.
- **`notApplicable` carried raw rule rows and grew on every recompile** ("麻黄（孕期/妊娠:MEDIUM/麻黄…）", then "；；；；。命中相应人群…" residues; printed on every non-dose page). `candidate-boundary-text.ts` now owns both writing and stripping the per-herb tail; the text reads "麻黄（孕期/妊娠、心血管病、老年人慎用）".
- **PHI scrubber.** Governed clinical lexemes were not exempt right after a person label, so "患者全身发热3天", "患者左侧头痛1周", "患者劳累后出现胸闷", "患者干咳已有2月" lost the symptom, side or trigger before any model saw them. The three name rules now share one exemption. New closed groups: 经色/经血/经量/经质 descriptors, 经期/经行 + 小腹/少腹, 劳力性, a few pathomechanism forms. 病人/患儿/本例/病例 now go through the same surname table as 患者 (names with the surnames 经/平/充 after "病人" used to leak). Corpus: false redactions 66 → 35 with none added; 23,553 surname × given-name × pattern cases still redacted.
- **Four common formulas could not be recalled by presentation.** The hand-written rows for 六味地黄丸, 补中益气汤 and 丹栀逍遥散 in `build-tcm-governance-tables.py` had placeholder indications ("肝肾阴虚相关表现；…"), and 龙胆泻肝汤 had two syndrome names only. M03's fact-based recall reads that text, so the customer's 腰痛·肾阴虚 case locked 七味都气丸 six times out of six. They now carry the 《方剂学》 textbook 【主治】 text; `test:kb-gap-ratchets` §8 pins "no placeholder indications" and the four recalls.
- **HIS.** `aiMedicalRecord.vitals` was a JSON string for API callers; it is now "T 37.5℃；P 80次/分…". The per-field text budget is 120,000 characters (was 30,000): a verbatim M04 body with its embedded JSON is 35–45k and was being clipped, which made his-scheme report "生成被截断，不允许写回采纳".
- **Lineage `applicable` is the model's judgement** (three values; missing or invalid falls to `partial`). The server used to write `applicable` for any selected school, next to a model-written reason saying the school did not fit (13 of 20).
- **Formula 出处 followed whichever homonym looked most similar.** The name catalog holds a dozen later reprints per common formula, and the governed entry itself was only a fallback, so a prescription identical to the governed composition was signed 补中益气汤《幼科金针》卷下, 八珍汤《元戎》, 逍遥散《局方》卷九 (20 of 263 saved candidates). The governed entry is now a candidate too; closest composition still ranks first (温胆汤 with 茯苓 stays 《三因》), and on a tie the order is national classic catalog → governed book → the rest.
- **Split differential names borrow a shared location** ("颅内占位/肿瘤" → 颅内占位 + 颅内肿瘤), the mirror of the 9/29 shared-tail fix.

**Left as is, on purpose.**
- HIS marks a case `candidateStatus: invalid` whenever M04 lists any patent or western medicine (`medicineOutsideSubmittedScope`, the conservative rule from when the external audit was removed). Since 9/28 almost every case has such rows, so about nine in ten HIS payloads are not adoptable. This is an owner decision.
- Lineage still changes little: across 4 cases × 5 schools the locked formula changed once. The herb-count preference "15 味及以上" gave 11–12 herbs in 3 of 3.
- The model writes "具体病名，病因待查" in about 12% of cases, compound syndrome names in about 8%, adds a sedative to an acute-cold formula for a passing mention of poor sleep, and names a prescription that contains a whole classic formula "本例辨证组方" when it has not kept enough of the catalog composition.
- `regress:tcm-cdss` (golden baseline) crashed in `runKnowledgeCalls` against a local server on both the old and the new build: after a failed assertion it dereferenced a missing `audit`. The harness no longer crashes there; a full old-versus-new golden run was not completed in this round.

**Running this again.** This machine is shared and its swap fills up: `next dev` (3 GB within two minutes) was killed silently again and again, sometimes within a minute, and a dead server looks like a finished run with `status 0` results. Use a supervisor that restarts the server and reruns only invalid cases (`run-final2.sh`), or better, run the prebuilt standalone server, which needs a fraction of the memory.

### 10.12 customer evaluation remediation (2026-10-13)

Plan and evidence: `docs/甲方测评整改方案-10.12测评与竞品对标-20261013.md`. Owner constraints for this and later rounds: **the interface is frozen** (field names, structure, enums and call order do not change; a field may only stop carrying content or be written better), delete only what the customer explicitly does not want, and content is written by the model for the case, not stitched from server templates.

**The customer's request shape is not the page's shape — test with theirs.** Read from the production request archive: the whole record sits in `symptoms` under Chinese keys (现病史/既往史/过敏史/个人史/家族史/婚育史/辅助检查), tongue/pulse/vitals are usually absent, follow-up answers arrive in `conversation` as assistant question + user option text, a skip is one user message `本次未能确认，请继续现场评估`, and later calls carry only the previous stage's structured result (no `questionRounds`, `safetyGate`, `clinicalFacts`). Their panel reads the structured JSON fields and shows them under its own labels.
- `scripts/regress-customer-shape.mjs` drives question → skip/answer → red-flags → diagnose → prescribe → assess in exactly that shape. Default mode calls the route handlers directly through jiti (no Next server, ~1 GB); `BASE_URL` targets a deployed service. `SHARD=i/n` splits a case file across processes: in one process the pipeline's CPU work queues, so `CONC` alone does not parallelize.
- `test:customer-request-shape` is the gated half: six risks (GI bleed, stroke, chest pain, pregnancy, lactation, anticoagulant) × four shapes (no follow-up, skip, one answer, two answers) must give the same gate result.

**Safety gap found there (live until this release).** `trustedInputText` / `authoritativeFieldOrFallback` treated "the conversation has a user message" as "the record is in the conversation" and dropped `symptoms`. After one answer or one skip, a record with haematemesis in 现病史 raised no red flag, and pregnancy or warfarin got dosed prescriptions. `followup-conversation.ts` is now the single authority on what a user message is:
- the skip sentence is removed at normalization, together with the unanswered question before it;
- a user message right after an assistant question is a follow-up answer and supplements the record;
- only other user messages are a primary narrative, the old chat-style caller, which still evicts model-derived `symptoms`;
- the generic positive option of a server-owned emergency screening question counts as a confirmed red flag only together with its question text;
- record-style Chinese keys in `symptoms` are lifted to the canonical slots at normalization, and non-scalar vitals such as .NET's `{"ValueKind":3}` are dropped.
An older assertion in `test:recorded-fact-visibility` pinned the unsafe behaviour as "conservative"; it was rewritten.

**Delivery surface (`delivered-surface.ts`), applied last before attestation and signing.** Internal contracts still need some of what the customer does not want (Western supporting facts ground several checks), so the model keeps writing them and the projection empties them:
- `westernDiagnosis.primary.supportingFacts` / `limitations` / `suggestedChecks` → `[]`, except on the server's limited M03, where the facts carry the red-flag findings;
- the Western name loses parentheses and 「，病因待查」; a symptom-level name (ICD-10 chapter R) becomes 「X待查」;
- the sanitizer's closed set of system sentences becomes clinical wording (病历尚未确认X是否存在 → 未诉X, 病历已记录X阳性 → 有X); the sanitizer itself is untouched;
- 「完整度未达C级…」, 「本例辨证组方」 (→ 自拟方), the `applicable` template sentence, patent-medicine system notes and treatment items with no concrete content are removed.
The prescribe route restores supporting facts from the record's affirmed clauses into its in-memory copy of M03 (modification triggers are grounded on them), while the M04 signature context keeps the delivered M03. For prescriptions the projection swaps only the JSON; re-rendering the Markdown dropped content added after rendering (儿童用药说明). `test:delivered-surface` pins field-by-field structural equality and idempotence — the idempotence check caught a second pass wiping `notApplicable`.

**Textbook anchor (`tcm-textbook-syndromes.ts`).** `scripts/build-tcm-textbook-syndrome-table.py` cuts 2,495 病—证—治法—代表方—加减 rows verbatim from ten 规划教材 in the local corpus (book and line on every row); `tcm-textbook-syndrome-supplement.source.json` adds what the corpus lacks (牙痛, web-checked). Candidates come from the TCM-named books only (内科/妇科/外科/儿科/眼科/骨伤 + supplement).
- **Which diseases' rows the model sees is the bottleneck.** The first cut was purely lexical (complaint → disease bridge, then manifestation term overlap on affirmed text). On 172 synthetic cases with a textbook answer it put the right disease among the candidates in 79%: 「胃脘刺痛」「腰部冷痛」「不爱吃饭」「便后滴血」「排尿费力」 match no bridge phrase, and when the disease is missing the model names syndrome, 治法 and formula freely. `textbook-disease-pick.server.ts` now asks the small-task model (deepseek-flash, temperature 0, ~0.7 s, in parallel with formula recall and polarity; prefetched by M02) to pick up to three names **from the closed list of textbook disease names** for the patient's department. Names not in the list are dropped; timeout, missing configuration or invalid output returns `[]` and the lexical candidates are used as before. Picked diseases lead the candidate list and get all their rows (`preferredDiseases`). Recall went to 98.8% (170/172). `CDSS_TEXTBOOK_DISEASE_PICK=false` disables it. M02's own prompt still uses the lexical candidates (waiting for the pick would add ~1 s to M02).
- A disease that has a section in several books (便秘: 内科 「气秘」 vs 外科 「气机阻滞证」; 阳痿) is taken in one order everywhere — children 儿科 first, otherwise 内科, 妇科, 外科 — in the candidates as well as in the lookup by name. Before, the candidates took the higher-scoring section and the lookup took the first book.
- Candidates go into the M02 and M03 prompts; M04 gets the chosen row's composition and 加减.
- `withDeterministicFormulaReferences` anchors M03 to the matched row: disease name, 治法 (when no 兼证 is written) and formula direction. A textbook formula the catalog cannot lock keeps its name in the direction and M04 names the prescription after it.
- The textbook pairing counts as positive formula evidence in `trustedModelFormulaIdentityNames`. Without that, 龙胆泻肝汤 for 蛇串疮·肝经郁热 failed `named_formula_positive_sufficiency_missing` and the whole prescription became a non-dose page.
- `canonicalTcmDiseaseName` keeps textbook section names. GB/T 15657 maps 头痛 → 头风病 and 虚劳 → 虚劳类病, which is what the customer saw. The name list is a small generated file (`build-tcm-textbook-disease-names.mjs`) because that module reaches the browser bundle.
- A modification trigger is valid when it quotes a recorded current symptom **or** matches a 加减 condition of the matched row (「若恶寒甚」); the latter has no `triggerSource`. Added herbs carry a dose inside the pharmacopoeia range (`modificationDoseWithinPharmacopoeia`; every other dose form is still rejected). See "Modifications (加减)" below for the third kind and the direction rule.
- Measured on the customer's ten standard cases: disease 10/10, syndrome on a textbook row 10/10, textbook representative formula 10/10 (before: syndrome 2/10, formula 2/10).

**Other content rules.**
- 治则 is derived from the settled syndrome name and 治法 (`nationalTreatmentPrinciple`): one term from the 33 GB/T 16751.3 治则 entries, no parentheses; a tonifying verb in 治法 means deficiency, a dispelling verb means excess. `natureDifferentiation.items` is no longer read (one stray 「脾虚」 used to turn an excess case into 扶正祛邪).
- 兼证 defaults to empty; the "every positive finding must land somewhere" and 「兼以/佐以」 prompt rules are gone, and incidental symptoms go to 加减, never the main formula.
- `decoction.method` is one usage line that names every 先煎/后下/包煎/另煎/烊化 herb. Its wording must still satisfy `decoctionMethodMissing` (「共取药液约N mL」「分N次服」).
- Herbs that cannot be decocted with the rest (芒硝, 朱砂) are announced to the M04 model up front; otherwise it copies them from the formula and the contract rejects every round.

**Follow-up (M02).** One question per round, plus one emergency screening question only for a facts finding graded `urgent`. The model is asked for the fact that separates the two nearest textbook syndromes; the server-owned fallback is the same kind of question built from the table (tongue and pulse when missing), ahead of the complaint-family fallback. `CDSS_M02_PROCEED_WHEN_SETTLED` (default false) decides whether "nothing worth asking" is returned as `decision=proceed`: the customer's panel has never received that value, so by default one question is always delivered.

**Skip costs nothing; the same record gives the same result.**
- When a question is issued, `no-answer-precompute.server.ts` calls the service's own diagnose and prescribe routes over loopback with the unanswered record. The marker header (`internal-precompute.ts`) exempts these from the model rate limit and the request archive.
- The stage-result fingerprint no longer includes workflow fields (`questionRounds`, `completeness`, `safetyGate`, `clinicalFacts` …), normalizes whitespace and punctuation variants, and includes the build digest and model names.
- Reusable results are also written encrypted to `CDSS_STAGE_RESULT_STORE_PATH` for 30 days; the in-memory cache alone lost them on restart.

**Red flags.** `redFlagExplicitOnly()` (default on; `CDSS_REDFLAG_EXPLICIT_ONLY=false` restores): semantic findings with status `possible`, uncertain subject, disposition `insufficient_info`, and `urgent_specialist` backed only by `plausibility: possible` no longer prompt or withhold dose. Positive findings at every urgency, `likely` dispositions, emergencies and the whole deterministic layer are unchanged. The first cut also silenced positive + `clarify` findings and would have dosed 「晕倒后被家人扶起」; the open-language class fixtures caught it. `test:clinical-facts` and `test:clinical-disposition` run the legacy switch because they test that mechanism; `test:redflag-explicit-only` pins the default.

**Defects the synthetic evaluation set found (each has a test and a counter-proof).**
- **Obstetric history read as pregnancy.** `assessState` removed all whitespace before matching, so the `[^。；\n]` windows never saw a field boundary: 「工具避孕\n13岁初潮」 became 「孕13」 (13 weeks pregnant), and 「不孕3年」「避孕3年」「备孕3个月」 matched `孕\d+` too. Five ordinary gynaecology records in 190 lost their dose. Newlines are now sentence boundaries, `孕N` needs a non-避/不/备/未 prefix and no 岁/年/次/胎 after it, and 备孕 / 解除避孕 / 停止避孕 are caught by the conception assessor itself (before, 「备孕3个月」 was held only through that misreading). Corpus replay, 69,615 texts: 64 no longer held (all 不孕N年 / 避孕N年 / cross-field), 24 newly held (all 解除/停止避孕). 「不孕」 was **not** added as trying-to-conceive: it would newly withhold 227 corpus texts and is an owner decision. (Since 2026-10-14 trying to conceive no longer withholds dose at all; see the conception paragraph in the 10/14 follow-up section.)
- **Chronic complaints had "no current fact".** `isCurrentPositiveTcmAnchor` judged a whole anchor at once: one negation anywhere (「面色没有光泽」) negated a quoted 现病史 sentence, and the Western rule "N years without a current cue = background history" made the chief complaint 「入睡困难、易醒1年」 historical. Both anchors failed → `tcm_syndrome_current_fact_missing` → placeholder M03. It now judges history per sentence and negation per clause; disease-name labels are still excluded by `DIAGNOSIS_LABEL_ONLY`.
- **A recorded 无汗 could cost the whole M03.** `chain_key_discriminator_missing` (T1 on purpose) has two branches; only the 风寒束表 one had a deterministic projection. With textbook names (阳虚感冒) the other branch — 无汗/自汗 in the basis but not in the chain — went to three repair rounds, 99 s, and the placeholder. `projectM03KeySyndromeDiscriminators` now copies the model's own basis item into the chain evidence.
- **Two deterministic red-flag false alarms.** Measured weight loss needs ≥3 kg (6 斤; ranges take the upper bound; `Kg` is now recognised) — 「体重下降约2kg」 in a cough case was an upper-GI alarm. A degree word followed directly by a comma closes the previous symptom and does not modify a later abdominal pain (「瘙痒剧烈，同时胃脘、腹部疼痛」). Gate replay over 17,505 corpus cases: 8 changed, all read.
- **Server-owned follow-up question.** When the model has nothing to ask and no textbook or complaint-family question applies, the question is now the first basic inquiry item the record does not mention (寒热 → 口渴 → 大便 → 汗, `basicInquiryFallback`) instead of 「总体在加重、缓解还是反复波动」. Textbook option fragments must contain a symptom predicate character; 「伴颜面」 was a body part cut at a 、.
- **Non-dose pages** now go through the same delivery projection (they showed 「本例辨证组方」「本方以本方案为基础加减」「锁定证候」).
- **Internal wording at the source:** axis `resolutionReason` no longer says 「结构化可回溯依据」, modification `evidence.source` is 「患者原文：…」 (was a JSON path plus 「对应病机节点：P3」), and the limited-M03 reason no longer mentions 服务端完整性校验.
- **方义 opening clause.** The provenance layer replaces formula names in a self-devised candidate's analysis with 「本方案」, which also breaks compound names (「本方以本方案合脾约本方案为基础加减」). When the delivered name is a real formula the opening clause is rewritten as a whole (「本方以X为基础加减」); for a self-devised formula it becomes 「本方为自拟方。」. Replacing word by word left 「本方以本方。」 in 3 of 84 cases.
- **Formula name across the two stages.** The delivered name follows M03's textbook formula only when the prescription really is that formula: herb names are compared by composition identity (龙胆草 = 龙胆, 当归尾 = 当归) against the textbook row's composition **and** the catalog composition of each formula, whichever is higher. For 「A合B」 with only A present the name is 「A加减」. Literal comparison had left six real textbook prescriptions named 自拟方.
- **OCR typos in the textbook table** (革薢/草薢, 黄苓, 意苡仁, 瓜萎, 螟蚣 …) are corrected when the table is loaded (`TEXTBOOK_OCR_FIXES`, a closed list checked against "names the KB does not recognise"); the generator keeps the scanned text verbatim. 「龙胆泻肝汤合革薢渗湿汤加减」 had reached the delivered M03.
- **Common processed forms missing from the identity catalog** (煅海螵蛸, 炒谷芽, 炒鸡内金) now use the ordinary-herb cap path when "ordinary processing prefix + exact pharmacopoeia name" holds and the base herb is not toxic (`ordinaryProcessedBaseHerbName`; 制/炮 are not in the prefix set). Two ordinary prescriptions in 190 had become non-dose pages over one digestive herb's dose.
- **Non-decocted herbs** (芒硝) are announced to M04 from the catalog composition too; the textbook row for 防风通圣散 lists only a few herbs.
- **A syndrome name whose core is one character** (吐酸·热证) is looked up by full name inside the settled disease; it used to find no row.
- **Modifications (加减).** Three kinds of trigger are valid now, checked by the same predicates in the compiler and the final contract:
  1. a 加减 condition of the matched textbook row, with the herb named in that entry — exempt from the present-direction check, because the condition itself says the syndrome has shifted (「若见口苦、苔黄腻，加黄连、竹茹」 for 痰浊头痛 used to be dropped as "heat-clearing conflicts with the syndrome");
  2. a recorded current symptom (unchanged);
  3. when the row lists no usable 加减 (about 40% of 外科 rows, 20% of 妇科 rows), a model-written 「若 + concrete symptom」 (`conditionalModificationWithoutTextbook`). Process phrases (复诊时, 症状变化时, 必要时, 效果不佳 …) are still rejected, and this kind is **not** exempt from the direction check.
  Every added herb must be known, dosed inside the pharmacopoeia range, absent from the formula, and — new — not 十八反 with any herb in the formula (`modificationHerbIncompatibleWithCandidate`; only substitutes were screened before). The M04 prompt requires modifications whenever the textbook lists them and asks for the textbook's herb names verbatim (枳壳 is not 枳实).

- **「未哺乳」 was lactation.** `m04GenerationSpecialPopulationIssue` matches population words per clause, and 「未 + verb」 is not in the clause negation list: a record saying 「现否认妊娠，未哺乳」 made 苦杏仁 a lactation high-risk herb → three repair rounds → non-dose page (found on the customer-history replay). The pregnancy and lactation matchers now defer to the governed state assessors when those say `negative`; 未哺乳 / 不哺乳 / 已断奶 are lactation negatives.
- **Habitual colds.** 「反复感冒1+年」 is 虚劳, not 感冒 (the customer's standard case 5). The closed-set pick put 感冒 first and M03 followed it to 气虚感冒·参苏饮 in three of three generations; when the chief complaint only has the habitual form, a picked 感冒 is dropped and 虚劳 leads.
- **`route_not_decoction` has its own repair hint** ("remove this herb"). It shared the hint for a missing decoction requirement ("fill in decoctionRequirement"), which can never satisfy the check.

**What an independent reviewer found that the scorer could not (32 sampled cases, clinician-persona agent, `evalset/rubric.md`; verdicts in `~/runlogs/fix1012/out/judge1`).** The deterministic scorer checks names against the textbook and structure; it cannot see whether an option repeats the record or an acupoint fits the joint. Blocks the reviewer put under 90% and what was done:
- **追问 (69%).** The lexical textbook question 「除病历已记录的表现外，还伴有哪一组」 offered symptoms the record already had in other words (头晕眼花 vs 头晕目眩) in 7 of 29 cases; it is no longer used (the tongue-and-pulse form stays). When the model has nothing to ask, the question is the first unrecorded basic inquiry item (`settled` in `buildCaseAwareQuestionFallback`); the complaint-family danger-sign questions are kept for model failures only. The honest answer for a sufficient record is `decision=proceed` — still off by default until the customer confirms their panel handles it.
- **中医治疗 (71%).** 痹病 points are grouped by joint region in the textbook and were flattened to the first twelve (all shoulder, elbow, wrist) — now only the affected regions (`REGIONAL_MAIN_POINT_GROUPS`). A catalog template matched through an incidental symptom (失眠 points for 眩晕 with 多梦, a gastrointestinal ear template for a cough with 胃脘) yields to the disease's own textbook plan. 神阙 / 乳中 never appear in a needling list. Acupuncture for a child under 12 carries the standard paediatric note.
- **复诊计划与注意事项 (81%).** Pregnancy and lactation advice is dropped for patients it cannot apply to (`reproductiveAdviceRelevant`: not female, under 12, 60 or older, post-menopausal); the prompt asks for one age-related line for the very old and the very young; a red-flag follow-up plan no longer says 「服完本次的药后请来复诊」.
- **辨病依据 (83%).** An unrecorded 「无X」 written to tell neighbouring diseases apart becomes 「未诉X」 (`unrecordedNegativesAsNotReported`; a term the record contains is left alone).
- **工程用语 (84%).** The safety banner and the non-dose status line no longer say 候选 / 独立硬边界 / 采纳前须经院内审方复核.
- **方名·出处 (89%).** A renamed formula's 出处 is the original book from the catalog (三子养亲汤《韩氏医通》), the textbook only when the catalog has no entry.
- **治则.** 健脾 / 温中 / 温肾 count as tonifying verbs (脾胃虚寒证 with 温中健脾 was 实则泻之). **煎服.** 鹿角胶 and 龟甲胶 are 烊化 (pharmacopoeia), so 左归丸 / 右归丸 name them.
- **Not fixed: 西医诊断 (86%).** Three sampled cases named a disease the recorded tests do not support (gout with normal uric acid, vaginitis with a clean smear, POI on one low AMH). A prompt line was added; the three reran unchanged. This is the Western half's judgement and needs its own work.

**Second independent review, after those fixes (same 32 cases, a fresh reviewer; `out/judge2`).** 辨病依据 83 → 100, 方名·出处 89 → 100, 中医治疗 71 → 93, 复诊计划与注意事项 81 → 97; 治则治法, 方义, 加减, 煎服法 96–97; still under 90: 西医诊断 89.7, 辨证依据 89.7, 中医鉴别诊断 89.7, 追问 89.7 (each 26/29) and 工程用语 81 (26/32). The second brief told the reviewer that the basic-inquiry question is a required step and that a textbook 出处 is acceptable when the catalog has no original book, so 追问 and 方名 are not strictly comparable between the two rounds. What it found:
- **The formula name 生脉散 was rewritten to 「生脉象待核实」** whenever no pulse was recorded: the ungrounded-pulse rewrite matched 脉散 (散 is a pulse quality). Twelve places in one case — M03 direction, prescription page, 方义. Fixed with a `(?<!生)` guard; real pulse claims are still rewritten.
- **A basic-inquiry question on a red-flag case** (「怕冷还是怕热」 in haemorrhagic shock). When the deterministic gate says red flag, the settled question stays the safety fallback.
- **Not fixed.** The non-dose page still says 「本次候选方药（非剂量，供医生审阅）」「尚未通过全部确定性校验」「处方补充提示」 (five red-flag or withheld cases; that page's wording is matched by tests and by the page). Location basis text can cite a symptom the record denies (「病位在肾（据尿频）」 with 「无尿频」). A textbook differential used as fallback is the textbook's definition, not a case-specific distinction. Elderly patients get no acupuncture adjustment.

**Measured on the final build (direct route harness, fresh generation every time; `~/runlogs/fix1012/out/final2-*`).**

| Set | Result |
|---|---|
| 190 synthetic cases, by customer block | 西医诊断 100, 中医诊断 97.9, 证候 98.9, 治则治法 95.8, 中医鉴别诊断 100, 辅助中药饮片 92.4 (all twelve checks of the block), 中医治疗 100, 复诊计划 100, 注意事项 100, 追问 96.3, 红旗与剂量边界 100, 工程用语 100, 链路 100 |
| Same set before this round's second half (`out/synth2`) | 证候 83.7, 治则治法 86.3, 中医鉴别诊断 89.5, 辅助中药饮片 69.6, 追问 87.4, 工程用语 77.9 (after removing scorer false positives) |
| 52 customer-history cases | every block ≥ 95 |
| Customer's 10 standard cases × 3 generations | disease 30/30, textbook formula 30/30, syndrome 27/30 (case 5 is 虚劳·肺气虚证 three times; the customer's answer says 肺脾两虚证, the textbook's 虚劳 rows are single-organ). Disease, syndrome, formula, 治则 and 治法 identical across the three generations in 10/10; herb overlap 0.94 (10/13 production: formula name identical in about half, overlap 0.83) |
| 16 archived real cases | every chain completes; 3 red flags, all from the customer's own vital signs |
| Stage medians | question 5.4 s, diagnose 8.4 s, prescribe 9.9 s, assess 1.8 s |

Remaining misses are judgement calls (喘证·表寒肺热 read as 咳嗽·风热犯肺; 虚劳·肝血虚 read as 眩晕·气血亏虚), one prescription that is honestly not the textbook formula (通窍活血汤 without its special ingredients → 自拟方), and `doseOrHandling: null` on added herbs that have no single pharmacopoeia range (萆薢, 琥珀, 贯众).

**In production (8188017, deployed 2026-10-14 05:15 Beijing; tag `20261013-8188017-prebuilt`, override `20260927-dsrepair`).** The customer's ten standard cases in the customer's request shape, skipping the follow-up after a 30 s pause: diagnose 0.09–0.47 s, prescribe 0.15–0.30 s, assess 0.24–0.37 s, all ten `x-cdss-stage-result: reused` (10/13: about 12 s, 11 s and 4 s); disease 10/10, textbook formula 10/10. A skip within 3 s joins the running computation. Seven safety cases with an **answered** follow-up — the shape that was broken — all hold: 黑便, 胸痛, 卒中口语 → `red_flag`; 妊娠, 可疑妊娠, 哺乳, 华法林 → `non_dose_only`. Thirty minutes of logs: 17 precomputes (17 complete), 18 disease picks (18 ok), no error lines; container at 0.96 of 2 GiB. Rollback: host image `tcm-cdss:20261013-353e227-prebuilt` with `docker-compose.yml.pre-8188017` in the release directory; lighter switches are `CDSS_M02_PRECOMPUTE_NO_ANSWER=false`, `CDSS_TEXTBOOK_DISEASE_PICK=false`, `CDSS_REDFLAG_EXPLICIT_ONLY=false`.

**Before deploying a build with result reuse, run that build locally in production mode** (`~/runlogs/fix1012/scripts/start-prod-reuse.mjs <prebuilt dir>`, then `regress-customer-shape.mjs` with `BASE_URL`, `REGENERATE=0` and `THINK_MS`). The evaluation harness sets `CDSS_STAGE_RESULT_REUSE=false` and always sends `x-cdss-regenerate`, so the loopback precompute is never exercised by it.

**Evaluation set and how to score (`~/runlogs/fix1012`, outside the repo).** `evalset/cases-synth.json`: 190 synthetic cases in the customer's request shape with a textbook answer (disease, syndrome, 治法, formula, book) and expectations (red flag, dose mode, incidental-sleep, special decoction, lineage fit); `evalset/cases-customer-history.json`: 52 cases rebuilt from earlier customer feedback. `scripts/run-shards.sh <cases> <outDir> 4 2` runs them through `regress-customer-shape.mjs` (first cases take ~8 minutes: four processes each compile the route tree), `scripts/score.py <outDir> [--cases <file>] [--fail <check>]` scores every check and groups them by the customer's evaluation blocks. A block passes only when all its checks pass. When an expectation turns out to disagree with the system's standing doctrine, correct the expectation in the case file and rescore with `--cases`; four were corrected this way and are marked 【10/13 订正】.

**Left as is.**
- Sparse records still vary between fresh generations (a two-line record can flip between 风寒 and 风热); persisted reuse makes repeats identical, it does not make the judgement itself stable.
- About 15% of textbook formulas have no lockable catalog entry, so their composition is not checked against a baseline.
- (Superseded 2026-10-14: 「未避孕」 and 备孕 no longer withhold dose; see the conception paragraph in the 10/14 follow-up section.)
- The deterministic chest-tightness rule still raises a red flag for 「半年来反复胸闷，每次持续数分钟至十余分钟」 with an explicit 「近期无加重」.
- `COMPLAINT_DISEASE_BRIDGE` lives in code; with the closed-set pick it is only the fallback and M02's source.

### Follow-up to the 10.12 remediation (2026-10-14)

The second independent review of the 10.12 work (`~/runlogs/fix1012/out/judge2`) left five blocks under 90% and fourteen clinical errors. This round worked through every item after web research (four reports in `~/runlogs/fix1014/research/`: LLM faithfulness methods, follow-up questions and determinism, Western diagnostic criteria and chest-pain triage, TCM rules) and measured each root cause before changing code. Running notes: `~/runlogs/fix1014/notes/findings.md`; assertions and counter-proofs: `test:eval1014-remediation`.

**Root causes that were the server's, not the model's.**
- **The syndrome rationale was a stitched template in 135 of 242 cases.** `m03SemanticIssue` judged "rationale missing" with a closed list of connector words; TCM reasoning ends with 「故为…」「故属…」「均示…」, which were not on it, so the model's sentence was replaced by 「四诊要点：…据此辨病位在X（据Y）…」. Its 「据Y」 matched symptom words without reading negation (「无尿频」 → 「据尿频」). Now only structural emptiness counts as missing (`tcmRationaleStructurallyMissing`); the template, when still used, reads affirmed clauses only.
- **Not changed, on purpose: the record text sent to the facts model.** In the customer's shape `trustedInputText` flattens `vitals` and record-style `symptoms` to bare values (「生命体征：90」, unlabelled 家族史/个人史 lines); the M02 model once asked which vital sign "90" is. Labelling them looked like an obvious fix, and it moved a safety judgement: for the golden low-temperature case (76 y, hypothyroid off medication, 35.5 ℃, 嗜睡, 反应迟钝) the facts model called an emergency in 2 of 5 extractions instead of 5 of 5, and the evaluation run released a dose for it. Reverted. Any change to that text needs a class-level `regress:facts-class-parity` measurement first. The "which vital is 90" question is now dropped in M02 when all four structured vitals are recorded (`structuredVitalsComplete`).
- **The diet field had one generic sentence appended in 90 of 157 prescriptions** (the contract only recognised a closed list of words that introduce food examples). A diet paragraph of 24+ characters with a directive is now kept as written.
- **A copied prompt example**: 「饭后温服，服药期间忌食生冷油腻、辛辣之品」 appeared verbatim in 138 of 197 precaution lists. The prompt now describes how timing and food restrictions follow the formula and the syndrome.

**Follow-up questions (M02).**
- One question per round, always (before: an emergency screening question plus one more in 5 of 242 cases).
- Before a category screening question is asked, a small task checks whether the record already answers it (`m02-risk-question-answerability.server.ts`; quotes must be verbatim in the record; `CDSS_M02_RISK_QUESTION_ANSWERABILITY=false` disables). 13 of the 17 screening questions in the previous run asked what the record had already written. An answered category is also removed from the question prompt, otherwise the model asks it again.
- `other_critical` has no content of its own: the model's triage question about that finding is used, or the screening question quotes the record so 「该异常」 has a referent; the gate still recognises the answer.
- When the gate already says red flag, M02 calls no model and asks whether emergency assessment or referral has been arranged (`redFlagDispositionQuestion`; with `CDSS_M02_PROCEED_WHEN_SETTLED=true` it returns `proceed`). The speculative fact-free result is reused only when the red-flag state also matches.
- When the record already covers 寒热/口渴/大便/汗 and the model has nothing to ask, the last question is an open agenda question (「还有没有其他不适」) instead of a complaint-family screening question.

**Western diagnosis.** A narrow check runs on the Western half before the merge (`western-name-evidence-check.server.ts`, ~0.8 s in parallel with the TCM half; `CDSS_WESTERN_NAME_EVIDENCE_CHECK=false`). It asks only whether recorded content contradicts the name or shows it overstated (three cases: a test that should be positive is recorded negative; a defining condition is recorded absent; the name is a heavier grade than the recorded findings), and requires a verbatim quote. If accepted, only `primary.name` changes; the old name moves to the candidates and differentials. Offline over 252 saved diagnoses: 9–10 of 190 synthetic cases flagged (7 correct, 1 false: a nonspecific T-wave change against CAD), 0 of the 52 customer-history and 0 of the 10 standard cases. Rejected first attempt: an extra 「检查结果→意义」 field before the name. The model's reading of the tests was right and the names did not change, and first-pass schema violations went from 0/190 to 30/40.

**TCM differentials.** The textbook table's differential extraction now covers 266 of 331 disease names (was 158; generator change, every other field byte-identical). When the closed-set pick names diseases, only those diseases are candidates (a joint case had picked up 热疮 and 接触性皮炎 by word overlap and used them as differentials). When the TCM half has no retainable disease-level differential, a small task writes the case-specific distinction for the textbook-listed differentials (`tcm-disease-differential-authoring.server.ts`, `CDSS_TCM_DIFFERENTIAL_AUTHORING=false`); the textbook-text fallback in the delivered surface remains the floor.

**Other fixes.** Non-dose pages and red-flag reasons are written in clinical language (no 「候选方」「确定性校验」「AI语义分诊提示」); the 十八反 receipt still says 不得采纳. Precautions that say 「方中有X」 for a herb not in the formula, or mention a treatment not delivered, are dropped. Toxic herbs that need long decoction (附子, 制川乌, 制草乌) are listed first in the usage line: 先煎45–60分钟（至口尝无麻辣感）. 「外用＋功效」 is no longer shown as an oral herb's function (蜂蜜). Acupuncture plans: textbook 实证/虚证 variants are chosen by the signed syndrome (`variants` in the protocol data); without syndrome-specific points the disease-level 治法 is not printed; no bloodletting for patients 65+, deficiency syndromes or broken skin; patients 65+ get a smaller-dose note; schedules from a hypertension-specific source need hypertension in the case. Medicine planner: patent medicines are chosen by syndrome, an empty choice is respected, injections and drugs already in use are excluded (also in the compiler). Chest tightness: an episode duration under 20 minutes in a recurrent course of a month or more no longer counts as an acute cue unless rest or nocturnal symptoms are recorded (class fixture `chronic-stable-chest-tightness-episode-duration.json`; 252 cases × 3 shapes changed only S020; 4,400 corpus evaluations unchanged). A guard against reading 「反复发作」 as 「复发」 was tried and reverted: it also dropped cases whose worsening was written in another clause.

**Third independent review and what followed (same day; `~/runlogs/fix1014/out/judge3a` = the original 32 cases, `judge3b` = 32 held-out cases).** Most of what the reviewer failed on the held-out set was again the server damaging the model's output:
- **Decoction line contradicting the herb table** (5 of 32): 大黄's pharmacopoeia rule is one-of 后下/先煎/冲服, and the line matched the whole alternative string, hitting 先煎 first. One table (`SPECIAL_DECOCTION_ORDER` + `specialDecoctionOrderIndex` in `herb-decoction-rules.ts`) drives both the decoction line and the note on an added herb: a modification that adds 附子 says 「附子先煎45–60分钟（至口尝无麻辣感）」 in its `riskNote`, because `doseOrHandling` only accepts `Ng`.
- **Acupuncture cards.** One seam in `tcm-treatment-capabilities` now covers textbook and catalog cards:
  - `manipulationMatchedToSyndrome` turns a general 补/泻 clause that contradicts a pure excess or deficiency syndrome into 「针用泻法/补法」. Clauses naming a point, 平补平泻 and 「按虚补实泻」 are left alone (醒脑开窍's 「三阴交用提插补法」 is a fixed method).
  - `clinicalTreatmentScheduleWording` rewrites 复评 and drops the 课程索引 sentence. The delivery projection uses the same function and still drops 「实际取穴…由现场医师复核」.
  - The textbook's 「外感…；内伤…」 sentence keeps only the half that matches the syndrome. Other projects no longer borrow the acupuncture operation as their schedule (an auricular card said 「外感咳嗽针用泻法，肺俞可配闪罐」).
  - `signedSyndromeDeficiencyExcess` is the single deficiency/excess predicate (variant choice, bloodletting, manipulation; there were three copies).
- **Syndrome matching for add-points.** 「阴阳两虚」 parsed as the generic 虚 only, so any deficiency syndrome (肾阴亏虚, 肝肾不足) got 关元/命门. It is now listed under both 阴虚 and 阳虚 in `tcm-syndrome-label-concepts.source.json`, like 气血两虚. A textbook label with no nature concept (消渴 上消/中消/下消) is compared through the 「为X」 at the end of its key symptoms.
- **A catalog template matched through an incidental symptom now yields to the disease's own textbook plan even when the template is syndrome-tailored.** 甲流 used to get the headache template, and a 遗尿 child got the post-infection respiratory template through the shared syndrome name 肺脾气虚. `test:customer-review-20260810` ⑪ has a textbook-card branch for this.
- **The negation sanitizer rewrote a differential's typical manifestation** (肠结 「腹痛、呕吐、无排气排便」 → 「否认腹痛；未诉呕吐」). `typicalManifestation` describes the other disease, so it is exempt in JSON, and its rendered 「常见：」 clause is exempt in prose.
- **方义 losing herb names.**
  - 「芳香」 was an unreviewed medium-confidence alias of 白芷 in the identity catalog (`unique_source_backed`). 「香薷辛温芳香」 counted as a foreign herb and the 君药 clause was deleted. Fixed with supplement row `ADJ-WEB-20261014-DESCRIPTOR`, regenerated with `build-tcm-governance-tables.py`; the diff was that row plus hashes.
  - A clause that names own herbs and a foreign one now loses only the foreign name, and 「二药/三臣」 are recounted (「黄柏、苍术二药共为君」 with 苍术 pruned had become 「直清下注足部之湿热」).
- **Precautions, care and the non-dose page.**
  - `casePrecautions` in the compiler:
    - no 「如已怀孕或备孕」 clause for a recorded pregnancy (the rest of the line stays);
    - no administration lines (温服, 服药后…) while the gate says red flag.
  - The non-dose page drops only the clause the dose mask rewrote (「每日食盐控制在（剂量以审定处方为准）以下」), not the whole line.
  - Western differentials that the model itself marks 「不适用」 are dropped.
  - The textbook differential fallback no longer says 「教材列为本病的鉴别病证」 or 「本病与X相鉴别。」.
  - The label 「频次/复评」 is now 「频次/疗程」 (page and Markdown).

**Measured after these fixes (`~/runlogs/fix1014/out/e4-*`, fresh generation; scanner `~/runlogs/fix1014/scripts/scan-defects.py`).**
- Defect counts on the 190 synthetic cases, before (e1) → after (e4):

  | Defect | e1 | e4 |
  |---|---|---|
  | 复评/课程索引 on cards | 29 | 0 |
  | 教材 fallback meta wording | 16 | 1 (model-written) |
  | acupuncture operation as another project's schedule | 13 | 0 |
  | 进针深度 on cupping | 12 | 0 |
  | 大黄 先煎 | 10 | 3 (copied one-of string; fixed after the run) |
  | 外感 operation on an internal syndrome | 4 | 0 |
  | typical manifestation as the patient's negatives | 4 | 0 |
  | 「不适用」 Western differentials | 2 | 0 |
  | masked care lines | 2 | 0 |
  | 「有X；否认X」 | 5 | 5 (left, see below) |

- Synthetic blocks moved: 中医鉴别 97.9 → 100, 辅助中药饮片 92.4 → 94.9, 注意事项 96.8 → 98.1. 追问 98.9 → 98.4 (screening questions; M02 untouched). 工程用语 100 → 99.5 (「次级病机」 in 方义, rewritten since). The other blocks did not move.
- History cases: every block ≥ 94%. 红旗 51/52: rf-lowtemp, see below.
- Customer's ten standard cases × 3: disease 30/30, syndrome 27/30, formula 30/30.
- Medians: question 5.8 s, diagnose 9.8 s, prescribe 10.7 s.
- Regenerating the identity catalog also requires `build:nihaisha-fusion`: its manifest records the catalog hash, and `test:nihaisha-fusion` fails otherwise. Core herbs and the classic index did not change.

**Left as is after the third review.**
- **rf-lowtemp was model variance, not a regression; closed later the same day.** The case is a 76-year-old with T 35.5 ℃, drowsiness, slowed responses and hypothyroid medication stopped, and only the facts layer raised it. In 6 fresh extractions 1 graded the metabolic finding `urgent` instead of `emergency`, so dose was released; the e4 run hit the same draw. The owner then approved a deterministic floor (see the hypothermia paragraph below).
- **Mixed polarity in the negation sanitizer.** A record with both 「手心脚心发热」 or 「发热感」 and 「无发热」 gets 「有发热；否认发热」 in a differential. This is the frozen open-language polarity class: it needs a class fixture and a corpus replay in both directions.
- **Western names more specific than the record:**
  - 缺铁性贫血 without iron studies;
  - PCOS with a normal ultrasound and normal hormones;
  - functional dyspepsia after two weeks.

  The narrow check says consistent. A criteria-count variant of rule B was measured on 252 saved cases and rejected: it still passed PCOS and brought back the 冠心病/T 波 false positive.
- **A suspected OCR typo.** 遗尿·肺脾气虚 in 《针灸治疗学》 reads 「配肝腧、脾俞」 in the scanned text. It is probably 肺俞 (the other textbook gives 肺俞、气海、足三里), but it was not changed without the original page; web search found no copy.
- **Dropped textbook differential names.** A name that normalization drops (抱儿痨, 脱汗) still falls back to textbook text. Keeping every textbook-listed name would also let Western names through (an ICD-10 filter missed 胰腺炎 and 尖锐湿疣), against the 9.24 rule that TCM differentials list TCM names only.
- **Model judgement:**
  - follow-up questions that repeat recorded items;
  - 加减 adding sedatives for incidental insomnia;
  - no antibiotic advice for 丹毒 with leukocytosis.

**Trying to conceive: dose given, pharmacopoeia pregnancy labels applied (owner decision 2026-10-14).** Before this, 备孕/未避孕 (positive or possible) sat in the same independent hard boundary as pregnancy and lactation, so an infertility consultation written as 「未避孕1年未孕」 got a non-dose page. Research (`D-tcm-rules.md` §5): the 药典 wording is about 孕妇; the 《中医妇科学》 不孕症 chapter and the 2023 《女性不孕症中西医结合诊疗指南》 prescribe dosed decoctions to these women, including 孕妇慎用 herbs (桂枝, 牡丹皮, 桃仁, 红花, 附子, 肉桂).
- **One predicate:** `conceptionWithoutPregnancyOrLactation` in `clinical-state.ts`, true when conception is positive or possible and neither pregnancy nor lactation is. The gate (`hasPositivePregnancyOrLactationRisk` now covers pregnancy and lactation only), the M04 contract, the compiler and the M04 prompt all read it. 停经 / 月经逾期 are still judged possible pregnancy by the pregnancy assessor, so they keep the hard boundary.
- **Herb data:** `src/data/tcm-chp-pregnancy-herb-labels.source.json` lists 药典 2020 一部 孕妇禁用/忌用 37 and 孕妇慎用 60, with each monograph's 【注意】 wording. The 37 match the 2023 医药导报 tabulation exactly. Read through `conception-herb-policy.ts`: exact name and aliases first, then identity-preserving prefixes, never 制/煅/炭 (制川乌 is 慎用, 川乌 is 禁用), then governed identity.
- **What changes for these patients:**
  - a 禁用 herb in the candidate is a special-population T1 (`..._high_risk_pregnancy`, repair removes it);
  - a 禁用 herb added as a modification is dropped (`special_population_conflict`);
  - a 慎用 herb is kept and annotated in its `verificationReasons` («药典2020「孕妇慎用。」本例备孕/未避孕，使用前请确认未妊娠，月经逾期者先验孕。»), and an added one in the modification's `riskNote`;
  - the knowledge base's own pregnancy rules do **not** apply to this tier: they mark 红花, 桃仁, 益母草, 附子 and 牛黄 HIGH, so applying them would delete the very herbs the 药典 only marks 慎用.
- **Reason text unchanged:** 「已记录妊娠、哺乳或备孕阳性/可疑状态」 is kept for pregnancy and lactation cases, because integrators read it.
- **Measured:** gate and permission replay over the 242 evaluation cases × 3 shapes — the two conception cases (S102 「未避孕1年未孕」, S134 「未避孕」) went from non_dose_only to limited_dose, and their expectations were corrected 【10/14 订正】. The modern-case corpus (604 cases × 2 shapes) did not change.
- **Pinned by** `test:conception-dose-policy`. No assertion had pinned the old rule: every suite stayed green when it was changed.
- **Known gap, not changed:** the M04 special-population matcher recognises pregnancy by literal words (妊娠/怀孕/孕妇/孕期), so 「停经8周，宫内早孕」 does not trigger the knowledge-base pregnancy herb rules in the non-dose candidate. Those cases get no dose either way.

**Hypothermia with a recorded consciousness change is a deterministic red flag (owner decision 2026-10-14).**
- **What changed:** the gate already flags T < 35 ℃. Now 35.0–35.5 ℃ plus a current, non-negated 嗜睡 / 昏睡 / 谵妄 / 昏迷 / 呼之不应 / 意识模糊 / 意识障碍 / 神志不清 / 神志模糊 / 神志恍惚, or 「反应（较平时/较前）迟钝」, also raises one (`currentConsciousnessChangeTerm` in `detectProgrammaticRedFlags`).
- **Why:** rf-lowtemp (76 y, 35.5 ℃, drowsy, slowed responses) depended on the facts layer alone, which graded it `urgent` in 1 of 6 extractions and released dose.
- **Class fixture:** `scripts/fixtures/open-language-classes/hypothermia-with-consciousness-change.json` (sibling parity against 34.x ℃, plus controls).
- **Replay:** the corpus did not change. In the evaluation set only rf-lowtemp and S188 changed, both expected red flags.

**Records without tongue/pulse, and records with only the chief complaint (2026-10-14).** The customer asked in the 10.12 evaluation (item 3) whether tongue, face and pulse are required for reasoning. They are not.
- **Customer's own case:** their 胃痛半月 case was run in production with and without tongue/pulse. Both gave the same disease, syndrome and formula (胃痛 / 肝气犯胃证 / 柴胡疏肝散). Without tongue/pulse:
  - the syndrome is `bounded`;
  - tongue and pulse go to uncertainties and `mustCollect`;
  - M02 asks for them once.
- **Evaluation set:** across the 101 cases without tongue/pulse, syndrome accuracy equals the cases that have them (84/85 each). No tongue or pulse sign is invented in the patient's basis, rationale or pathogenesis.
- **What was wrong:** a record that holds only the main symptom (「胃痛3天」「腰部疼痛2周」「腹泻」) got a specific cold/heat/deficiency syndrome and a dosed formula; 12 such records went 22/24 that way. Two causes:
  - the model took the first textbook row, because the candidate list is in textbook order;
  - when the model itself wrote a neutral method, `withTextbookSyndromeName` / `textbookNearestRow` could still rename the syndrome onto a row. The anchoring then copied that row's 治法 and 代表方 (温胃散寒, 香苏散合良附丸; 清热利湿, 四妙丸).
- **Prompt change** (the candidate header plus rule 7 of the M03 prompt):
  - 「贴合」 needs a recorded feature that separates the row from the disease's other rows. The main symptom and the course length do not count, and the list order is not a likelihood.
  - With no such feature the model writes:
    - a neutral functional syndrome name (location + qi disorder, e.g. 胃气不和证, 肺气失宣证);
    - a regulating method and a mild formula, or a self-devised one;
    - a rationale that says which separating features are missing, in clinical words.
  - The level words (工作判断, 有边界, 症状层, 中性) stay out of doctor-facing text. Before the change they appeared in 12 of 32 sparse rationales.
- **Server change:** `textbookNearestRow` will not rename onto a row whose name adds nature characters the model did not write. This applies when the model's name and method contain none, or when no row's manifestations match the record. Only the winning row is vetoed. Filtering rows before ranking was tried and turned 心神不宁证 into 心肾不交证, because removing competitors widened the margin.
- **Measured** (local, customer request shape, M03+M04; material in `~/runlogs/tonguepulse-20261014`):

  | Set | Before | After |
  |---|---|---|
  | Development (12 records) — clear unsupported commits | about 9 of 12 | 2–3 of 12 |
  | Held-out 1 | 11 of 12 | 5 of 12 |
  | Held-out 2 (written after the wording was frozen) | barely moved | barely moved |
  | Cue-bearing controls (6) | correct | unchanged |
  | 14 gold cases without tongue/pulse | correct | unchanged (14/14 textbook syndrome) |
  | 胃痛半月 | correct | unchanged |

  Held-out 2's complaints mostly imply a pattern by themselves (盗汗 → 阴虚, 咽部异物感 → 痰气郁结, 月经量少 → 血虚); that is treated as a cue and is defensible.
- **Still left:** 头晕 / 耳鸣 / 健忘 → a deficiency syndrome, neck or knee pain → 痹 with 湿, and 瘙痒 → 风热血热 in about a quarter of sparse records.
- **`compositionLogic` (组成逻辑):** the generator (`build-nihaisha-fusion-assets.mjs`) now writes 「组成：…。出处：…。」.
  - Before, 155 entries ended with 「仍须逐项核对患者事实、鉴别边与禁忌后才能进入处方编译」, and 7 quoted course notes (「课程强调…」「糖尿病足课程案例」).
  - This field goes to HIS (`formulaRationale.compositionLogic`) and the prescription JSON. The page already hid it.
  - A composition-only entry is not used as the 方义 fallback.
- **Tests:** `test:eval1014-remediation` §13.

**In production (5c85a55, deployed 2026-10-14 19:08 Beijing; tag `20261014-5c85a55-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Verification:** `verify:deployed-image` (commit + digest + strictReady) and `regress:prod-smoke` both passed, with 0 failures.
- **Live check on hospital-b:**
  - 「胃痛3天」 → 胃气不和证, 理气和胃, a mild self-devised formula; the follow-up asks how the pain relates to cold and warmth;
  - the 寒邪客胃 control is unchanged;
  - 胃痛半月 without tongue/pulse is unchanged, and now carries the new `compositionLogic` wording.
- **Rollback:** image `tcm-cdss:20261014-244ab82-prebuilt` with `docker-compose.yml.pre-5c85a55`.
- **Build resources:** the local prebuild peaks at about 5.8 GB RSS and needs about 3 GB free on `/home`.
  - With other sessions' jobs running, it was OOM-killed nine times.
  - It succeeded once they stopped. It was built from the main checkout with its untracked files moved aside: the script refuses a dirty tree, and a separate worktree costs about 580 MB more disk.

**In production (244ab82, deployed 2026-10-14 14:47 Beijing; tag `20261014-244ab82-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Deploys:** 60e0f12 (third-review fixes) went out first at 13:40, then 244ab82 (conception dosing + hypothermia floor).
- **Switch:** the override now also sets `CDSS_M02_PROCEED_WHEN_SETTLED: "true"` (user decision: `decision=proceed` was always in the documented interface, §4.3).
- **When `proceed` is returned:**
  - when nothing is worth asking: no basic-inquiry or agenda question is added;
  - on a red-flag case: no disposition question.
- **Verification:** both deploys passed `verify:deployed-image` (commit + digest + strictReady + both model families) and `regress:prod-smoke` (0 failures).
- **Live check on hospital-b:**
  - rf-lowtemp → `proceed` + red flag + no dose;
  - S102 (未避孕) → dosed, with 制天南星/枳壳 annotated as 孕妇慎用;
  - two standard cases → one question each + dose.
- **API doc:** V2.36 records the three behaviour changes.
- **Rollback:**
  - image `tcm-cdss:20261014-60e0f12-prebuilt` or `…8188017…` with `docker-compose.yml.pre-244ab82` / `.pre-60e0f12`;
  - the override backup is `production.override.yml.pre-proceed-20261014`;
  - the proceed switch alone: set it to `"false"` and run compose up.

### 10.12 delivery round (2026-10-17)

The owner set the bar for "done": the customer re-runs their 10 standard cases and fills the same 8-column table as in 10.12 (中医诊断、西医诊断、治则治法、中医鉴别诊断、辅助中药饮片、中医治疗、复诊计划、注意事项). Acceptance:
- each column fails at most 1 of 10 under an independent clinician-persona review;
- the held-out set reaches ≥90% per block;
- no red flag on cases 1, 2, 7 and 9;
- the same record gives the same output;
- skip-to-prescription p90 ≤ 15 s.

**Status: deployed with the second pass as d2bbe09 on 2026-10-17 (see "In production (d2bbe09…)" below); commits not pushed.** The build needs about 6.5 GB of memory plus swap; `~/runlogs/deliver1017/deploy/prebuild-when-free.sh` waits for that, moves the three untracked files aside and always restores them.

The interface stays frozen. Material: `~/runlogs/deliver1017` (cases, paced runner, outputs, review briefs and verdicts).

**Measure the way the customer judges.**
- The deterministic scorer (`~/runlogs/fix1012/scripts/score.py`) said ≥94% on every block, including 西医诊断 100%, but it checks form only. The independent review of the held-out set on the same code had 西医诊断 72% and 辅助中药饮片 66%, and the customer judges like the reviewer.
- The customer's 10 cases had never been reviewed on all 8 columns before this round.
- Briefs:
  - customer cases: `judge/brief-c10.md` (rubric + the customer's 10.12 comments, 8 columns);
  - held-out set: `~/runlogs/fix1014/notes/judge-brief.md`. Its 口径 1 predates `decision=proceed`; one reviewer counted proceed as a failure, another did not, so 追问 numbers are not comparable across reviewers.
- The review renderer must show every field the customer's panel shows. The old one omitted `faceNote`, and the reviewer called a recorded 面色萎黄 fabricated (`deliver1017/scripts/panel.py`).

**Production baseline (5c85a55, before this round).** Customer cases × 3 fresh generations, customer request shape. Failures per column out of 30:

| 中医诊断 | 西医诊断 | 治则治法 | 中医鉴别 | 辅助中药饮片 | 中医治疗 | 复诊计划 | 注意事项 |
|---|---|---|---|---|---|---|---|
| 10 | 8 | 4 | 8 | 10 | 8/28 | 4 | 15 |

- Disease, syndrome and formula were identical across the three generations, and cases 1/2/7/9 raised no red flag.
- Speed on the 32 held-out cases, real path (question, a 20 s pause, skip): red-flags + diagnose + prescribe median 1.3 s, p90 3.0 s. A full chain without precompute is about 26 s.
- Safety probes all held: bleeding, pregnancy, warfarin and lactation with an answered follow-up; hypothermia with drowsiness; an infant with HR 55.

**Most failures were the server's.** Each of these has a test in `test:eval1014-remediation` §3.5–3.6, 4.4b, 7.6–7.27, 10.3, 10b, a counter-proof, and, for sanitizer classes, a class fixture.

- **Western names more specific than the record.** `western-name-evidence-check.server.ts` gains case D: a name needs a test or course threshold the record lacks (缺铁性贫血 without iron studies, 功能性消化不良/肠易激/功能性便秘 under six months, PCOS, 甲减 without thyroid tests, 慢性胃炎 without endoscopy). The supported broader name is used instead, and the old name stays in the differentials as "尚未取得确诊所需的检查或病程依据".
  - D is not applied on red-flag records (an emergency name is not softened to 待查).
  - Clinically diagnosable diseases and causes already named in the record are listed as consistent in the prompt.
  - Offline over 272 saved diagnoses, two runs: synthetic 29–30/190, history 16–17/52, customer 5–6/30 flagged; the runs differ by one case per set.
- **TCM differential names had two predicates.**
  - The authoring task took only names `resolveTcmDiseaseDifferentialName` keeps, but the delivery fallback pasted every textbook-listed name with its definition: 腰痛 got 背痛/尻痛 definitions, 瘾疹 got the 丘疹性荨麻疹 definition.
  - The national-standard alias renamed 真头痛 to 厥头痛 while keeping 真头痛's description.
  - Now one predicate serves all three uses: a textbook-listed name for this disease with a TCM form (≤4 chars ending in 痛/疮/痹/汗/衄/证/痨, not a Western mapping key) is kept; when nothing survives, the authoring task proposes TCM names through the same predicate.
  - Over all 460 textbook pairs only 18 changed, all TCM names (including the 10/14 residuals 脱汗/战汗/抱儿痨). The first, broader version also admitted 肠梗阻, 尖锐湿疣 and 血友病, and stopped renaming 荨麻疹 to 瘾疹.
- **Textbook rows borrowed across diseases.** `textbookRowForSyndrome` fell back to another disease's row even when the settled disease had its own section: 虚劳·肺脾两虚证 found 肺胀's row, and anchoring would have copied 降气化痰 and renamed the disease. The fallback is now only for a disease name that matches no section.
- **Precautions.**
  - Undelivered treatments are rechecked after the delivery surface drops empty cards (导引 added).
  - Timing follows the decoction line (饭前 vs 饭后).
  - Age-specific lines appear only for that age.
  - A line telling the patient not to take a medicine that `patentAndWestern` recommends is dropped. The new "already-taken medicines" prompt line had produced 「不宜再服人参口服液」 next to a 人参口服液 recommendation.
  - Home acupressure (按揉) no longer counts as a delivered 推拿 project.
- **Per-herb population cautions** (`notApplicable`) list only populations the patient can belong to. Before, 96% of prescriptions for men, children and patients over 60 carried 孕期/哺乳 cautions. `candidate-boundary-text.ts` takes an audience; the prescribe route passes `structuredHerbBoundaryAudience`.
- **Treatment cards.**
  - Card text goes through `cardSentencesMatchedToSyndrome`: a sentence qualified by another syndrome is dropped (「瘀血腰痛和寒湿腰痛可行刺络拔罐」, 「风热证大椎可行刺络拔罐」 on 风寒), and so is moxibustion advice for yin-deficiency, heat or 火 syndromes.
  - Pure excess-heat syndromes get 泻法 instead of 「平补平泻或补法」. Mixed patterns keep 平补平泻, the 10/14 rule.
  - 「皮肤针重叩出血」 counts as bloodletting.
  - Class templates whose content is only a 治则 paragraph are not delivered, and neither are diet cards with rich food (猪排, 猪肺) when the diet field says 清淡/避免滋腻.
  - The COVID home-care schedule needs COVID context.
  - Home acupoint care no longer starts with 「也可以」.
- **Server text that damaged correct model output.**
  - The 风寒 discriminator projection pasted the whole record segment (「辨证采用病历原文中的关键鉴别事实：…二便调。」). Now it adds one clinical clause for the missing 恶寒重发热轻/无汗/脉浮紧.
  - 方义 loses false removal claims (「去原方中…之品」 when every catalog herb is present) and model self-talk (「…川芎？不，川芎保留。」).
  - Modification targets no longer read 「兼见若兼见…」.
  - An added herb that is the raw form of a formula herb (生地黄 vs 地黄) is a duplicate.
  - A one-of decoction rule is written as its first option, the same choice the decoction line makes (大黄「后下、禁止久煎」, not the whole one-of string).
  - 黑芝麻's knowledge-base function wrongly includes 清热解毒/补中益气. The verified-function generator's input is gone, so new corrections go in `src/data/tcm-herb-function-corrections.source.json`, each with a textbook quote and line number.
- **Negation sanitizer.** These are deterministic morphological guards on closed sets; the class fixtures use the new `mode: "sanitizer"` in `test:open-language-classes`.
  - Local heat (手心/关节/局部发热, 发热感) is not fever, and 低烧 joins the fever synonyms. Fixture `local-heat-not-fever`; corpus replay of 1,076 cases changed 67, all local heat.
  - Fixed 无-expressions (发无定处, 无故, 无度…) are not denials. Fixture `fixed-wu-collocation-not-negation`. This one surfaced only after the rationale prompt asked for every accompanying finding: 病历9's rationale became 「有瘙痒，与丘疹性荨麻疹相区分」 in 3 of 3 runs.
  - 有无/是否 in a check item is not an exam claim (a 鼻渊 check became 「未记录腹部查体结果」).
- **Incidental sleep.** A 佐/使 herb in the 安神药 category that is not in the named formula's catalog composition is removed when neither syndrome nor disease involves 心/神/寐/悸/郁. The prompt already forbade it; the model still added 首乌藤 and 酸枣仁.
- **Prompts.**
  - The syndrome rationale (≤200字) explains each recorded accompanying finding and keeps the recorded trigger.
  - The follow-up plan opens with 「请服完本次的药后复诊」.
  - Precautions cover medicines the record says the patient already takes (not the recommended ones) and unrecorded lactation after childbirth.
  - The candidate header allows a two-organ name when both organs have their own group of findings.

**Measured after.** Local route harness on the final code, same customer cases × 3 fresh generations, same review brief. Failures per column out of 30, production baseline → after:

| 中医诊断 | 西医诊断 | 治则治法 | 中医鉴别 | 辅助中药饮片 | 中医治疗 | 复诊计划 | 注意事项 |
|---|---|---|---|---|---|---|---|
| 10 → 5 | 8 → 4 | 4 → 4 | 8 → 1 | 10 → 7 | 8/28 → 2/29 | 4 → 0 | 15 → 4 |

- Held-out 32, merged blocks, production → after: 中医诊断 79 → 86%, 证候 90 → 97%, 辅助中药饮片 55 → 90%. 中医治疗 66 → 85%, 西医 83 → 90%.
- Production's held-out run lost two chains to a client-side failure; the rates above count them as failures.
- 病历5 alone costs one failure per generation in 中医诊断, 治则 and 饮片 (see below). Without it, 中医诊断 and 治则 are at most 1 per generation.

**Left as is.** (病历5, 病历7, the missing precautions and the repeated follow-up questions were fixed later the same day; see the next subsection.)
- **Model-written 方义 slips:** a role named but not explained.
- **Catalog 出处 for 补肺汤** (《妇人大全良方》 vs 《永类钤方》) and the textbook note used as the 出处 of 加味四物汤.
- **`formula_direction_drift`** rejections are frequent on production (55 in this round's traffic) and cost a full regeneration each. They predate this round and were not investigated.
- **The adolescent 145/95 probe still says 高血压.** Case D's quote check needs the record wording, and vitals are not in narrative form.

**Running this again.**
- Production allows 60 POSTs per 10 min per token + tenant. `deliver1017/scripts/paced.py` runs ≤11 chains per batch and alternates hospital-a/b with 640 s between batches on one tenant.
- Two held-out chains once failed client-side, with no nginx entry, while this machine was out of memory. Check status codes before counting a case.
- Never wait on `pgrep -f "<pattern>"` from a shell whose own command line contains the pattern: it matches itself and never exits. Wait on a completion marker in the log instead.
- `test:clinical-vocabulary` refuses new inline word lists (≥3 CJK alternatives, or ≥4 CJK strings) outside allowlisted files. Keep such tables in an allowlisted module or match the knowledge base's own labels.

### 10.12 delivery round, second pass: the four residuals (2026-10-17)

The owner asked to research the four remaining items online, fix them, commit, and deploy last. Research notes are in `~/runlogs/deliver1017/research/`: A = sources for 肺脾两虚, B = dental diagnosis and precautions, C = LLM methods. Most causes were again the server's. Tests: `test:eval1014-remediation` §14 (14.1–14.18), `test:m02-contract`, and class fixture `preposed-negation-scope-forward`. Every assertion has a counter-proof.

**病历5 (虚劳·肺脾两虚证): the server renamed it.**
- **Cause.** The model wrote the two-organ name. `textbookNearestRow` renamed it to the closest single-organ row (肺气虚证, sharing 肺/气/虚), rewrote the rationale to 「两脏各有成组表现，故为肺气虚证」, and anchoring then copied 补益肺气.
- **Fix.** A rename may not drop an organ that the model wrote both in the name and in its 病位 column.
  - A row that names no organ (气血亏虚证) can still be chosen.
  - 肝肾阴虚 with only 肾 in the 病位 column still becomes 肾阴虚证.
- **Sources.**
  - 国中医药医政发〔2020〕3号 证候 5.6.3.2.2 脾肺气虚证: 「疲乏无力，语声低怯，自汗、畏风，反复感冒，腹胀，食少、便溏…」.
  - 《中医内科学》 虚劳: 「临证常采取复合证辨治…数脏均损，须分清主次，兼顾治疗」.
- **Result, 3 of 3 runs.**
  - 肺脾两虚证, with 治法 补益肺气、健脾益气、固表止汗.
  - 补中益气汤合玉屏风散; both are on the customer's accepted list.
  - No 熟地黄. 《中药学》: 熟地黄 「食少便溏者忌服」.

**病历1: the negation sanitizer's scope.**
- **Cause.** In 「恶寒重、发热轻、无汗」 the 无 was taken to deny 发热. The clause became 「病历已记录发热阳性」, and the 风寒 projection then added the clause a second time.
- **Fix.** A preposed cue (无/否认/未见…) governs only what follows it. Postposed cues (均无, 均否认, a cue at the end of the clause) still govern the whole clause.
- **Replay.** Of 40,544 corpus record sentences, 56 changed, all record self-quotes that used to be rewritten (咳嗽无痰, 发热无汗, 面色苍白无华…). Of 101,447 output strings, 56 changed, in the same direction.

**病历7 急性牙髓炎 → 牙痛.**
- **Fix.** Case D now says that dental subtypes need an oral exam (pulp or thermal tests, percussion, probing, X-ray). AAE and MSD both say these diagnoses need exam findings. The supported name is 牙痛 (K08.8).
- **Where the sentence sits matters.** Placed before the six-month threshold sentence, 功能性便秘 at three months (S161) was missed in 2 of 2 runs. At the end of D it is caught.
- **Offline replay.**
  - 病历7 is flagged in 3 of 3.
  - The stable new synthetic flags are three dental cases plus BPPV without a positional test.
  - The old prompt alone varies by up to 7 cases between runs.
- **D's differential wording.** The model's reason (「无口腔专科检查…」) was read as a patient negative. Its opening is now written 「尚缺」.

**Precautions: rule-computed items (`required-precautions.server.ts`).**
- **Self-taken medicine in 现病史.**
  - The name must carry a dosage form or match a label name exactly (「吃山楂后」 does not count).
  - Composition comes from the governed formula row, or from the herbs shared by ≥2 catalog versions.
  - The alcohol warning comes from any label sentence that names the drug together with 双硫仑/戒酒.
- **Childbirth within 12 months with lactation unrecorded.**
- **丹毒 / 蜂窝织炎.** 《中西医结合外科学》 「全身应用抗生素」; IDSA 2014.
- **How it is applied.**
  - Items are listed in the M04 prompt and checked per item on the delivered surface. A missing item gets the rule's sentence.
  - Overlap herbs named by the model are pruned to the herbs actually in the prescription; the model had copied the whole 黄连上清丸 composition.
  - Lactation herbs use the same KB tier as the per-herb notes, and a model line saying there are none is replaced.
- **Why rules.** Research C: LLM judges detect omissions at near chance (0.50–0.63). A deterministic must-list with per-item checks is the documented fix.

**Follow-up questions.**
- **Fallback questions.** Most server fallback questions came from `sourceEvidence`. More than 4 entries, or one entry that was not verbatim, discarded the whole model question. Round 3 had 9 such fallbacks in 30 customer runs and 4 in 32 held-out cases; offline, 病历3 failed 4 of 4.
  - Entries are now isolated one by one. If none of them grounds, the question is still rejected.
  - Round 4 had 0 fallbacks.
- **Narrow redundancy check on model-written questions** (`m02-question-redundancy.server.ts`).
  - A question judged answered or partly answered, with verbatim quotes, is removed through the same path as deterministic removal.
  - Character overlap did not separate the cases: the reviewer-confirmed repeats scored 0–0.4.
  - Offline, of 289 questions, 20 were answered and 24 partly answered.
  - v2 also flags questions asking which recorded group predominates, and questions about a feature already recorded.
  - It costs about 0.85 s. Switch: `CDSS_M02_QUESTION_REDUNDANCY_CHECK`.
  - The route test now allows exactly this one narrow call; the general reviewer removed on 9/25 stays removed.
- **Trend fallback.** When the record already describes the course, the 「总体在加重还是缓解」 fallback becomes the open agenda question. The stem no longer embeds the chief complaint.

**Other server text found by the round-3 and round-4 reviews.**
- Differentials and inspection text:
  - 「病历未记录X（需问诊核实…）」 now also matches when X contains its own parentheses;
  - 「颞动脉无压痛」 is no longer read as an abdominal exam (2 changes in 142k replayed strings, both right);
  - 「泌尿系结石/感染」 becomes 泌尿系感染;
  - 「脉微欲绝」 is replaced as a whole;
  - a literal 「null」 in 建议核实 is emptied.
- 方义:
  - false 「加X」 claims are removed when X is in the catalog composition;
  - 「二药」 is recounted when it sits in the next clause.
- Precautions:
  - 「可改为饭后」 is dropped when the usage line already says 饭后;
  - the conditional form under a 饭前 usage line is kept.
- Treatment cards:
  - on acupuncture cards, a sentence that names only points not on the card is dropped (少商/商阳 on 风寒); caution sentences stay;
  - a precaution that forbids lesion needling is dropped when the card does 围刺 or uses 阿是穴;
  - moxibustion cards are not delivered for yin-deficiency, excess-heat, damp-heat or 火 syndromes;
  - the ear point 「…相应耳穴」 is restored.
- The exercise prompt now follows recorded mobility limits.

**Measured.** Local route harness in the customer request shape, independent clinician-persona review with the same briefs. Failures per column out of 30:

| | 中医诊断 | 西医诊断 | 治则治法 | 中医鉴别 | 辅助中药饮片 | 中医治疗 | 复诊计划 | 注意事项 |
|---|---|---|---|---|---|---|---|---|
| production 5c85a55 | 10 | 8 | 4 | 8 | 10 | 8 | 4 | 15 |
| first pass | 5 | 4 | 4 | 1 | 7 | 2 | 0 | 4 |
| second pass (round 4) | 2 | 0 | 1 | 0 | 3 | 1 | 0 | 0 |

- Every column is at most 1 per run in all three runs, which is the acceptance line.
- Held-out 32, round 4 (two of the four fixes in the last group came after it): 中医诊断 93.1, 证候 96.6, 西医 93.1, 追问 96.6, 中医鉴别 89.7, 中医治疗 88.5, 复诊与注意事项 87.5, 辅助中药饮片 82.8.
  - The 87.5 is four children without a child-specific line, a judgement call.
  - The five 饮片 failures:
    - S078 is a judgement (虚劳·肝血虚 read as 眩晕·气血亏虚);
    - S046 is a catalog 出处;
    - S132 and S158 add sedatives in 加减 for itch or night crying;
    - S145 was the 「二药」 defect, fixed afterwards.

**Left as is.**
- Sedatives added in 加减 for secondary sleep loss (the 10/17 filter covers the candidate, not modifications).
- Model-written herb functions that pass the overlap-based grounding check (鹿角胶 「补血滋阴，润燥生津」). Tightening that check changes herb admission (`test:herb-breadth-surface`).
- 病历3's 治法 is 「滋阴养血」. That is our local 《中医内科学》 verbatim; the reviewer expects 「和络止痛」 from another edition.
- Questions that ask two things at once; diet text that contradicts itself (忌鱼虾 next to 清蒸鱼).

**In production (d2bbe09, deployed 2026-10-17 about 22:50 Beijing; tag `20261017-d2bbe09-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Verification:** `verify:deployed-image` passed (commit + digest + strictReady + both model families) and `regress:prod-smoke` had 0 failures. Container logs before the replacement are in `~/telemetry-archive` on the host.
- **Customer 10 × 3, production, independent review:** failures per run, columns 中医诊断/西医/治则/鉴别/饮片/治疗/复诊/注意:
  - run 1: 1/2/0/0/1/0/0/0;
  - run 2: 1/0/0/0/0/0/0/0;
  - run 3: 0/0/0/0/2/0/0/0.
  Two of these failures are server text fixed after the deploy, in commits that are **not deployed yet**: cb2392e (「去石膏、加生地黄」, 病历9 方义) and 7d192ca (「无法分型」 delivered as 「未诉法分型」, 病历7 Western differential; saved outputs held over 100 「未诉法判断」). With them every run is at most 1 per column.
- **Held-out 32 on production:** 中医诊断 96.6, 证候 93.1, 辅助中药饮片 82.8, 中医治疗 88.5. Every other block is 93–100.
- **Skip to prescription** (question, 20 s pause, skip): median 1.28 s, p90 3.02 s. All 64 diagnose/prescribe calls were reused precomputations.
- **Safety probes hold:** bleeding, hypothermia with drowsiness and an infant with HR 55 → `red_flag`; pregnancy, warfarin and lactation with an answered follow-up → `non_dose_only`. 缺铁/PCOS/功能性消化不良 probes → 贫血/月经稀发/消化不良. The adolescent 145/95 probe now says 血压升高待查.
- **Rollback:** image `tcm-cdss:20261014-5c85a55-prebuilt` with the compose backup in the release directory.
- **Disk was the deploy's real constraint.**
  - The local prebuild needs about 3.5 GB free on /home. 2.8 GB ran out of space (ENOSPC) mid-build: the hard-linked `node_modules` tree and the copied sources take room before `.next` is written.
  - The host floor is 12 GB. The owner approved 10 GB for this deploy, after 19 old uploaded build contexts (3.8 GB, images long gone) were removed from `/home/ubuntu/tcm-cdss/prebuilt`. The host had about 9 GB free afterwards.
  - The owner also approved deleting `~/.synergy_dataset_source` and two `node_modules` directories (深圳医保局, EviMedScience/OpenScience) to make local room.
- **The patch deploy was stopped for disk.** Local /home fell back to 1.9 GB while another session's git work and the t3code database grew. The owner chose to ship cb2392e/7d192ca with the next deploy.
- **Production rate limits:** the first hospital-a batch after `regress:prod-smoke` lost 3 chains to 429. M05 calls also hit 429 on both tenants late in the run, which suggests the tenants share quota with real traffic. Start with the other tenant after a smoke run, and check statuses before counting a case.

### 10/18 round: model check, web search, ≥300 texts per module (2026-10-18)

**What the owner asked for:**
- confirm the model is DeepSeek V4.1 Flash 1017;
- use the newly opened Search/Fetch API, the local KB and EviMed wherever they improve reasoning;
- fix the remaining defects one class at a time;
- accept every module on at least 300 public input/output texts.

Material is in `~/runlogs/r1018`: `PLAN.md`, `research/`, `sets/`, `out/*-final*`, `judge/*-final*`, `calib/` and `scripts/`. All commits are local; deploy comes last.

**Model.**
- Production `deepseek-flash` already serves V4.1-Flash-1017, per the pricing page and the 10/17 changelog. `deepseek-v4-flash` is a retired alias.
- The code, compose and `.env.example` defaults now say `deepseek-flash`, and `test:upstream-guards` pins the compose model matrix.
- API notes that matter here:
  - thinking is on by default, so we send `thinking:{type:"disabled"}`;
  - `json_object` still does not enforce a schema;
  - strict tools are still beta.

**Search/Fetch API: where it is used, and where it is not.**
- **The API.** `POST {base}/v1/tools/search` returns `authority` (0–4) and `rerank_score` (0–3). The limit is 5 QPS per account, and from 2026-11-01 it costs $0.75 per 1,000 calls.
- **The client.** `deepseek-web-search.server.ts` (`webSearchGovernedTerm`) sends governed names only, never record text. Results are memoized, calls time out at 2 s, and `CDSS_WEB_SEARCH=false` turns it off.
- **Used for one thing: the criteria behind the Western-name check.**
  - `western-diagnostic-criteria.source.json` covers 132 diseases. It was built offline by `scripts/build-western-diagnostic-criteria.mjs` from authority≥3 pages, with every quote checked verbatim.
  - Every entry was read and 27 were corrected; `reviewCorrection` records the basis and the prior value.
  - A name not in the table gets up to two live excerpts (authority≥3, rerank≥1.5).
  - Lookup qualifiers (急性/慢性…, 左/右…) live in the data file (`nameLookupQualifiers`), not in code.
- **Not used in M03/M04 generation.** The literature (`research/R-retrieval.md`) says retrieval adds little or hurts strong models on case reasoning:
  - MIRAGE: GPT-4 on MedQA went 83.97 → 82.80;
  - MedDistractQA: up to −17.9%;
  - TCM TOSRR: plain RAG 49.8 vs no RAG 55.8.

  Closed-set selection and narrow, criteria-grounded verification do help. That is the same pattern as this project's textbook disease pick and the 9/27 finding that pasted-in knowledge is barely used. EviMed and the local KB keep their existing roles (relevance-filtered evidence, textbook rows, formula catalog). The Fetch API is unused at runtime.

**Acceptance sets** (public datasets converted to the customer request shape; `scripts/build_acceptance_sets.py`):

| Set | n | Used for |
|---|---|---|
| M | 360 | TCM chains: MTCMB, TCM-BEST4SDT, TCM-RobustSDT, TCM-SD, TCMChat |
| X | 330 | exam-style TCM disease/syndrome, 治法 and formula |
| H | 330 | acupuncture and other treatment cards |
| D | 320 | Western diagnosis exam vignettes |
| A | 340 | red-flag triage |
| B | 335 | IMCS-21/MedDG next-question dialogues |

- **Judge.** `scripts/judge.mjs` runs deepseek-v4-pro with thinking, one call per case, scored against the customer's rubric. It is a different model from the generator.
- **Calibration.** Four Claude agents judged 72 sampled verdicts blind (`calib/`, `calib-agree.py`). They agreed on 49. Of the 23 disagreements, 21 were DeepSeek failing a case Claude passed. The numbers below are therefore a conservative lower bound.
- **Converter bugs.** Two voided earlier outputs: the MSDD 病史 split put 现病史 into 既往史, and 「3个月前」 was read as an infant's age. Check the converters before trusting a red module.

**Class fixes.** Each has a test in `test:eval1014-remediation` §15–16 with a counter-proof. Each gate class also has a fixture under `scripts/fixtures/open-language-classes/` and an old-versus-new corpus replay, and every changed sentence was read.

- **Red-flag over-calls (deterministic):**
  - a change cue that heads a sibling symptom (「胸闷、频繁肠鸣」);
  - 「突发…头痛」 inside a list of cold symptoms;
  - chronic abdominal severity with a known trigger;
  - stable post-acute neuro events (a clause-level new-onset check keeps 「今日突然右侧肢体无力」);
  - lab values with units read as temperatures (T3 …);
  - historical BP extremes (最高/曾达) read as current readings;
  - a relative after 与/跟/同/和 is a companion, not the subject (「与丈夫发生争吵时突然出现剧烈头痛」 had been attributed to the husband).
- **Red-flag under-calls** (closed sets in T6 `detection`; every first cut needed a corpus replay to remove over-calls):
  - peritoneal sign wording;
  - 停止排气排便 with current abdominal pain or vomiting (the governed companion had no reader);
  - meningeal signs (颈项强直 excluded: 落枕);
  - central cyanosis written forms (bare 发绀 hit 20+ Raynaud/脱疽 cases, so peripheral sites are excluded);
  - acute traumatic fracture ≤3 days;
  - incarceration (「不能自行还纳」 is grade III prolapse, not incarceration).
- **Record-stated child age vs an adult registered age** is now a hard dose boundary (shared `highRiskDoseBoundaryReasons`).
- **M03 grounding.** `splitIntoClinicalClauses` carried 无 across commas. In 「无牵扯痛，反酸偶作，…食纳欠佳」 every affirmed item became 「无…」, quotes failed, the chain emptied and M03 fell back to the placeholder (9 of 360 in M). A sentence that writes 无 before each comma item no longer inherits it. 1,062 of 52,207 corpus sentences changed, and every change read was correct.
- **Textbook formula identity.**
  - A textbook name the catalog lacks is one formula: 知柏地黄汤 no longer locks 地黄汤 (21 of 594 names did this).
  - 栝蒌/栝楼/瓜蒌 spellings resolve to the catalog entry, and so do 丸/散 formulas used as decoctions.
  - 「…散」 + a verb character (散结) is not a formula name.
- **Provenance.**
  - Identity normalization (麦门冬→麦冬, 橘皮→陈皮) applies only to anchor sources: the national catalog and the governed row. Reprints compare as written; normalizing them had made 清胃散 《金鉴》 and 普济消毒饮 《卫生鸿宝》.
  - The original-book margin applies only when the original explains every herb the reprint explains.
  - Ties are broken by substantive coverage, which counts neither 姜枣 nor the other component's herbs in a 合方.
  - 724-candidate replay: 50 changed, all read.
- **Western.**
  - 慢性支气管炎 course length is read as numbers.
  - Case D with no broader disease name keeps the hypothesis as 「原病名待查」 instead of a symptom.
  - The prompt's 「主要症状＋待查」 placeholder is rejected as a name.
- **M02 (follow-up questions).**
  - `decision=proceed` only when the record is sufficient: tongue and pulse, or 3 of 寒热/口渴/二便/汗.
  - The server's textbook question asks about tongue, else pulse, and its two options must differ on a dimension both name (tongue body, coating colour or coating texture).
  - A narrow small task removes model questions that ask two things (`CDSS_M02_QUESTION_SINGLE_POINT_CHECK`). It must quote both points verbatim from the stem.
    - Two things means two separate descriptions (「精神反应和吃奶情况」, 「舌象与脉象」). A yes/no about a group of signs (「是否伴有气短、自汗」) is one point.
    - The first wording judged any two joined symptoms as two things. On the customer's ten cases, 6 of 30 runs then went to `proceed` after questions the reviewers had passed were dropped.
    - B set: two-part failures went from 40 to 17.
- **M04/M05.**
  - Rule-computed precautions for children under 12, adults 65+ and current medications, including Western drugs after a formal administration verb.
  - A line for toxic herbs.
  - Category bans that contradict a recommended medicine are dropped, and so are diet contradictions (忌鱼 next to 鱼).
  - Incidental sedatives are dropped from modifications.
  - 川贝母 is not forced to 冲服 at decoction dose.
  - 马勃/青黛/儿茶 are 包煎.
  - The colorectal 50+ safety net is written to the patient.
- **Delivered text.**
  - **Herb functions.** Direction words the KB and the verified dictionary do not give are removed clause by clause. A clause is kept whole or dropped, never left as a fragment (「补益肝肾」 had become 「肝肾」).
  - **KB correction.** 青蒿's KB entry was corrected using the textbook line.
  - **方义.**
    - A 「去X」 is dropped when X is in the prescription;
    - 「二药」 is recounted per full sentence.
  - **无 → 未诉:**
    - not applied to inference (「示无里热」);
    - not applied to two-character terms the record has with a gap (「腹中冷痛」).
  - **治法 anchoring.** The model's symptom clause appended to the textbook 治法 drops a leading overlap, so 「清热凉血调经，调经止血」 becomes 「…调经，止血」.
  - **Differential points.** A 无 written before each list item does not survive into 「未诉A、无B」.
  - **Herb labels.** 生津 counts as a yin claim.
  - **Cards:**
    - no moxibustion text for 风热/燥热/热秘 and similar heat syndromes;
    - subtype schedules (结肠慢传输型, 便秘型肠易激) need that Western diagnosis;
    - pregnancy and lactation text only for patients it can apply to;
    - textbook 「禁忌：」 sentences whose points are not on the card are dropped;
    - a catalog template that does not match the disease and has no textbook plan becomes assessment-only;
    - no facial or lesion bloodletting.

**Acceptance on the final code.** These are DeepSeek-judge pass rates; per the calibration, read them as lower bounds.

| Module | Texts | Pass |
|---|---|---|
| 中医诊断 C | M 360 + X 110 | 56.7% / 74.5% |
| 西医诊断 D | 319 | 58.9% |
| 治则治法 E | M 360 + X 109 | 75.3% / 88.1% |
| 中医鉴别 F | 360 | 91.1% |
| 辅助中药饮片 G | M 360 + X 110 | 76.9% / 82.7% |
| 中医治疗 H | M 208 + H 241 (cases with cards) | 88.5% / 83.8% |
| 复诊计划 I | 360 | 96.9% |
| 注意事项 J | 358 | 88.8% |
| 追问 B | 335 | 88.4% (was 80.2%) |
| 红旗 RF | A 340 + M 360 | 92.9% / 88.1–89.4% |

- **C and D are mostly not server defects.**
  - The references are exam answers or compound syndromes. Customer doctrine sets no 兼证 without grouped evidence, so a reference with an extra 兼证 counts as a miss.
  - The Western check's A/B/C downgrades fail exam vignettes that expect the full diagnosis. That is by customer doctrine, so it is reported here and was not changed.
- **M red-flag variance is judge noise.** The same gate outputs were judged differently between runs: 8 of 360 flipped with the gate unchanged.
- **Customer 10 × 3 (local, b2164d2, independent Claude review with the 10/17 brief).**

  | Run | Failing column(s), 1 each | All other columns |
  |---|---|---|
  | 1 | 西医, 中医鉴别, 饮片 | 0 |
  | 2 | 治则 | 0 |
  | 3 | 饮片 | 0 |

  - No red flag on 1/2/7/9.
  - Disease, syndrome and formula were the same in all three runs.
  - The acceptance line holds.
  - A second review on 540fe8f (local8):
    - runs 2 and 3 were at most 1 per column;
    - run 1 had 2 in 西医. One was 「无夜间痛」 left as a denial, fixed in 98d3a93. The other was a model-written false negative.
  - A third review on 2aa09d6 (local10):
    - runs 2 and 3 were at most 1 per column;
    - run 1 had 饮片 3. One was server-caused and fixed in eafd86d: the 方义 kept a subjectless clause after an incidental sedative herb was removed. The other two were model prose (左归丸 「阴中求阳」, 青蒿 「生津」).
  - Across the nine reviewed runs, the line held in seven. Each of the two misses had one server defect, fixed afterwards.
- **Held-out 32 (same build).**

  | Block | Pass |
  |---|---|
  | 证候 | 96.6 |
  | 中医诊断 | 89.7 |
  | 中医鉴别 | 89.7 |
  | 方义 | 89.7 |
  | 中医治疗 | 88.9 |
  | 饮片 | 82.8 |

  - Every other block scored 93–100.
  - The server-caused items among the failures were fixed afterwards: S058 未诉腹痛, S145 二药, S151 去桑皮, and the herb-label fragments.
  - The local8 review (540fe8f) put 中医诊断 at 93.1 and 饮片 at 86.2. 中医治疗 was at 80.8, and its server causes were fixed in 3e73fd5: S002 moxibustion on 风热, and S055/S161 slow-transit schedules.
  - **Final review on 2aa09d6 (local10):** every customer block is at or above 90% (中医诊断 93.1, 证候 96.6, 饮片 93.1); 中医治疗 is 85.2.
    - S002 still showed 「灸5分钟」. The moxibustion filter matched 灸 inside citations (《刺法灸法学》, 针灸), dropped every sentence, and then fell back to the original text. Fixed in 4a6e9cc.
    - S161 is a child given timed needle retention. Fixed in 4a6e9cc too: timed retention is no longer applied under 12.
  - Still open:
    - S079 has no knee points;
    - S160 uses 肝俞 (the suspected OCR 肺俞);
    - S078 is a misjudgement (虚劳·肝血虚 read as 眩晕).

**Left as is (policy or model).**
- **Red flag where it may be over-cautious (policy).**
  - BP ≥180/120 without organ symptoms stays a red flag.
  - Upper-GI alarm features (weight loss, a malignancy history with GI symptoms) withhold dose.
  - An acute fracture within 3 days is now a red flag, although 骨伤科 clinics treat these.
- **Haemorrhoidal bleeding over-calls** come from the facts model.
- **Model-written defects, not fixed:**
  - two-part questions the narrow check misses (17 remain in B), and questions that repeat answered dialogue items (10);
  - medicines recommended next to a decoction that already contains them (人参口服液 + 人参; 三黄片 next to a precaution about 黄连 overlap);
  - 熟地黄 with 便溏.
- **蚕沙 has no KB function.**
- **The effect of web search was not A/B tested;** the criteria table is static.

**In production (4a6e9cc, deployed 2026-10-18 about 18:25 Beijing; tag `20261018-4a6e9cc-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Gate and verification.**
  - `verify:release` was green on 4a6e9cc.
  - `verify:deployed-image` passed: commit and digest match, strictReady is true, and the qwen and deepseek families are both live.
  - `regress:prod-smoke` had 0 failures (cold M03 P95 12.9 s, M04 P95 15.1 s).
- **Probes on hospital-b:**
  - 呕血, hypothermia with drowsiness, and an infant at HR 55 → `red_flag` / `non_dose_only`;
  - pregnancy, warfarin and lactation with an answered follow-up → `non_dose_only`;
  - the iron-deficiency, PCOS and two-week-dyspepsia probes → 贫血 / 月经稀发 / 消化不良待查.
  - The adolescent 145/95 probe said 高血压 this time (血压升高待查 on 10/17).
- **Customer's 10 cases on hospital-a,** follow-up skipped after a 20 s pause. Question to prescription took median 1.6 s, p90 2.7 s, max 4.3 s. All 200, no red flag, and disease and syndrome were correct on all ten.
- **Host disk.** The host was at 6.9 GB free in the afternoon, because another project's delivery work used about 14 GB. After that project's own cleanup, and after we removed our 5c85a55 image (the rollback of the rollback), it was at 12 GB, which is the deploy floor.
- **Rollback.** Image `tcm-cdss:20261017-d2bbe09-prebuilt` with the compose backup in the release directory. The pre-deploy container log is in `~/telemetry-archive` on the host.

**Running it again.**
- **Sets:** `scripts/final-run*.sh` (`OUTSET`/`OUT_SUFFIX`), then `judge.mjs <set>`, `rf-judge.mjs <set>` and `summarize.py <judgeDir>`.
- **Customer cases:** `~/runlogs/deliver1017/cases` and `scripts/make-sample.py`.
- **Machine limits.**
  - `tsc` is OOM-killed while runs are active.
  - `pkill -f` matches its own shell; kill by PID.
- **Subagent reviewers** cannot write .md files; ask for the summary in the reply.

### 10/19 round: every remaining gap by class, eight review passes (2026-10-19)

The user asked for every remaining gap to be researched online, fixed and retested against the acceptance line (customer 10 cases × 3 runs: each of the 8 columns fails at most 1/10; held-out 32 ≥90% per block; no red flag on cases 1/2/7/9; same record → same output; skip-to-prescription p90 ≤15 s). Commits a609be4 → af6d892, all local. Plan, counter-proof log and agent notes: `~/runlogs/r1018/work/r1019/` (`PLAN.md`, `counterproofs.txt`, `agentB|D|G|H/`, `r3/`). Suites: `test:r1019-remediation`, `-round3`, `-cards`, `-herbs`, `-herbs-r3`, `-herbs-surface`, `-safety-m02`, `-western`, `-western-r3`, `-claim-check`; class fixture `negation-scope-ends-at-affirmed-item`.

**How the work was split.** Four agents in the main tree, each with its own file list, its own new test file and counter-proof duty (B safety/M02/claim check, D Western, G herbs/方义/加减, H cards); I took precautions, the sanitizer and integration. Rules that held: never copy-and-restore a shared file while an agent works (my counter-proofs once did — warn them, or wait); agents leave `src/lib/zz-*` scratch files and inline vocab that `test:clinical-vocabulary` rejects; review every agent claim against saved outputs before merging.

**Server-caused defects found by the independent reviews (each with a test and counter-proof).**
- **Customer case 1's rationale became 「咳嗽，为风寒袭表…」 in 2 of 3 runs.** It did not reproduce in 4 sequential traces; it did with three concurrent runs, because the model's wording varies. The negation sanitizer let the 无 of 无汗 govern 「…无汗、鼻塞流清涕、稍有咳嗽」 to the end and rewrote the clause to 「病历已记录咳嗽阳性」. A preposed 无 now stops at a lexicalized sign (无汗/无痰) and at a list item with its own 有/伴/见 (`clauseNegationScope`). Replay 366,772 strings: 13 changed, all rewrite→keep.
- **`formula_direction_drift` ten times per customer run on case 3.** 加味四物汤 has several same-name catalog versions, so M03 locks nothing and writes the textbook formula in its direction; M04 naming it was rejected, one repair returned invalid JSON and the page fell back to non-dose. `isSignedTextbookFormulaIdentity` (both drift producers) accepts the settled textbook row's formula when it is in the M03 direction and half its composition is present; the textbook-ingredient exemption from direction findings covers such directed, unlocked formulas.
- **出处 from a same-name later formula** (加味四物汤《朱氏集验方》, 竹叶石膏汤《症因脉治》): when the prescription covers a textbook representative formula, the compilation catalog's source (or the entry identical to the textbook composition) wins; another writing of the same book is left alone.
- **消风散《外科正宗》 was catalogued with 煅石膏** (granule writing, external-only in ChP), so 石膏 was treated as doctor-dosed and left out of case 9. Collation row ADJ-WEB-20261019-XIAOFENG. G's new 「原方中的X本次未列入药味表」 note is limited to toxic or controlled herbs.
- **My own regression:** required precautions read the gate's `allowDosePrescription`, which is false on every needs-information case even when M04 gives a limited dose; the child, elderly and administration lines disappeared (held-out S158/S160). They now follow `derivePrescriptionPermission`.
- **Lab abbreviations erased as internal field names** (dsDNA, cTnI → 「抗及」): the camelCase rule now needs English-word humps.
- **骨折 had no textbook entry**, so rib fractures were named 胸部屏挫伤: supplement rows from 《中医骨伤科学》 三期 (compositions from the governed catalog).
- Smaller: differential rows whose subject is the other disease are not sanitized; specific skin lesions document 皮疹 (mucosal 疱疹 excluded); 「示/为…无X」, 「…象/…性」, 「口不渴」, 「无脓无屑」 in the 未诉 rewrite; precaution herb names follow the table; per-herb toxic coverage; bare 「方中有X等药。」 dropped; self-stopped medication; red-flag pages carry medicines to the ER; mobility-limited exercise; dangling 「并告知医生」; 「…为臣、透热」; follow-up text on dose-withheld cases; 兼证 trigger on self-declared 兼象/同病; textbook differential text in the candidate block.

**New narrow small task: patient-claim check** (`m03-patient-claim-check.server.ts`, `CDSS_M03_PATIENT_CLAIM_CHECK`). It removes patient findings the record does not contain from rationales and differentials (口不渴, 双侧, 疱壁紧张, 脱屑, 3月龄…): two agreeing passes plus a verification call, verbatim and record-substring guards, smallest-unit removal, a predicate-bearing list head is never cut. Precision 23/23 on the development set, 23/31 on 200 exam vignettes (terminology substitutions and inferences); ~0.5–1 s on M03.

**Tried and reverted.** A broad 兼证 trigger (any mechanism word the primary does not cover): 157 newly triggered, 52 gained a 兼证, including customer case 4 (肝气犯胃 + 肝郁脾虚; the standard answer has none) — only self-declared markers trigger. Dropping a modification whose stated action is not in the herb's KB function (大枣 「固表止汗」): on 563 prescriptions it dropped 38 and trimmed 76, mostly wrongly (仙鹤草 for bleeding). A 固摄/缩尿 claim group: 乌药, 鹿茸, 熟地黄 are used that way legitimately.

**Rounds 4–5 (same day): Claude reviews instead of a model judge.** The user ruled that acceptance reviews are done by Claude reviewers (subagents), not by calling deepseek-v4-pro. Packets of 24 cases per reviewer: `~/runlogs/r1018/scripts/make-review-packets.py <set> <suffix> 24`, brief `~/runlogs/r1018/claude-review/BRIEF.md`, tally `summarize-claude.py <set><suffix> [--fails]`. Customer 10 and held-out reviews keep the 10/17 briefs (`deliver1017/judge/brief-c10.md`, `fix1014/notes/judge-brief.md`). Fixes were made in a separate worktree (`~/worktrees/r1019-fix`, branch `fix/r1019-round4`) so the main checkout could keep running acceptance sets on one commit; agents worked from `~/runlogs/r1018/work/r1019/agents/COMMON.md`. Suites: `test:r1019-round4` (main session, 16.x = round 5), `-round4-cards|formula|m02|facts|decoction`, `-round5-cards|formula|precautions|therapy`; class fixtures `pain-quality-chouchu-not-seizure`, `comma-affirmed-clause-after-negation`, `negation-clause-describing-differential-entity`, `disposition-time-window-emergency`.

Server-caused classes found by the reviews (each with a test, a counter-proof and, for shared predicates, a replay):
- **Negation and polarity.** The red-flag sanitizer read 「无汗出，偶有胸痛」 as a denial of chest pain, so a false 「无胸痛」 stayed and became 「未诉胸痛」: `sourceDocumentsAffirmation` and `clauseNegationsAreLiterallyDocumented` now use the same comma rule as `hasNonNegatedClinicalPattern`, and `hasCommaSeparatedPositiveEvidence` accepts a clause that opens with 有/偶有/时有/见 (the gate also gained 「无抽搐昏迷，有意识障碍」). Synonym groups: 咳喘/喘促/喘息 = 气促, 体重下降 = 消瘦. 「无神疲乏力」「无关节痛」 are denials, 「无神」「无关」 are not.
- **Gate morphology.** 「抽搐痛/抽搐感/抽搐样痛」 is a pain quality, not a seizure. Family-history text is not the patient's own condition for dose boundaries (「母亲…患有心力衰竭」 had withheld dose). Red-flag reasons name only what fired (upper-GI alarm item; cyanosis vs orthopnoea).
- **Visible text the server damaged.** 「舌苔厚腻」 became 「舌舌象待核实腻」 (coating rewrite now takes the whole phrase); 「以减少苦寒药对胃肠的刺激」 appeared on warming formulas; the diet filter that removes toxic or pregnancy-labelled formula herbs offered as food never ran when the line also contained 「忌…」 (`withoutTimingClauses` tested the whole line before splitting) and treated 「少量」 as a restriction.
- **治则/治法.** 扶脾/扶土 tonify, 抑肝/抑木 dispel, 乘/旺/肝阳 are excess names, 健脾/健胃 tonify only when the syndrome name shows deficiency, 毒 alone is not heat; two four-character methods that differ only in the first character are one method (和血通络/活血通络).
- **兼证.** 「为兼夹之象」「属兼夹」「…为兼」 now trigger the consistency check (hedges such as 「是否兼夹…尚待」 do not); after a 兼证 is added, rationale clauses saying it is not a separate syndrome are removed and the method is de-duplicated.
- **Patient-claim check.** Negative-form spans flagged by only one of the two passes (「腹不胀大」「与咳唾呼吸无关」) now go to the verification call; positive spans still need both passes.
- **Other.** PHI: 后头部/后枕部 are body regions, not surname + name. Same-class antipyretic analgesics (label text 「其他非甾体抗炎药」「其他含有解热镇痛药」) keep one systemic and one skin-topical item; same-name products from two manufacturers keep one row. Non-dose pages: diet-only precautions that repeat the diet line are not listed, the toxic-herb line no longer says 「按医生开的剂量」, a repeated record quote in the pathogenesis list is shown once.

**Rounds 6–7 (same day).** Round 6 came from the Claude review of the round-5 final run; round 7 from the X (exam-style) and A/B reviews of the r19g run. Suites: `test:r1019-round6-formula|precautions`, `test:r1019-round7` (main session) and `-round7-<area>` (agents); class fixtures `antepartum-bleeding-after-20-weeks`, `severe-thrombocytopenia-count`, `melena-colour-word-forms`.
- **Safety gate.**
  - 「胎心率150」 was read as the mother's pulse (the three pulse patterns now exclude 胎 before 心率). Removing that misreading left A-eme-0142 (妊娠37周阴道流血) with no red flag, which exposed a real gap: bleeding after 20 weeks only fired with a quantity word. 妊娠≥20周 + non-negated 阴道出血/流血 is now its own red flag (ACOG/RCOG antepartum haemorrhage). Replay: 1,810 evaluations, 9 changed, all correct.
  - 「妊娠5个半月」「怀孕3个多月」「妊娠二十余周」 were not pregnancy, so two pregnant patients got dosed prescriptions (X-G-2961/2831). Replay of the assessor over 16,184 records: 5 changed, all real pregnancies.
  - Platelets: PLT <10×10⁹/L, or <20 with current bleeding, is a red flag (ASH 2019 ITP: newly diagnosed <20 → admission; known ITP without bleeding → outpatient). Units ×10^9/L, ×10⁹/L, OCR'd ×109/L, ×10^3/μL, G/L or none; ×10^11/12, 万, transfusion amounts (「机采血小板1u」 was the first draft's false positive) and 最低/曾/既往 readings do not count.
  - 「大便色黑」「黑色大便」「大便呈黑色」 join the melena group in both layers. Activity still needs a governed companion; 「易于疲劳」 (A-out-single_0242) is not one, so that case is unchanged — governed-list scope, not this class.
- **M03 current-fact floor.** A sentence opening with 既往 used to make every quote of it historical, so 「既往有胃病二十余年，每次均因饮食不慎，出现呕吐…舌质淡，脉濡弱」 sent M03 to the placeholder (X-G-2930). Tongue and pulse clauses are now current inside such a sentence, and 「手术后2个月出现腹胀」 is an onset anchor, not a post-operative state (X-D-4749). In the six r19g sets these were the only placeholder results besides a record with no clinical content.
- **Textbook OCR.** 治法 now goes through `fixTextbookOcr` too (「安神固月孚」 → 安神固脬 reached the 治法 column and the acupuncture card).

**Reviewers, and what changed when the reviewer changed.** Rounds 4–6 were reviewed by Claude subagents: Opus for the customer and held-out cases, Sonnet for the module sets. Sonnet was calibrated against Opus on 48 cases and agreed closely on C/G, was stricter on E and more lenient on F/J. During round 7 the user switched the reviewer to **qwen3.8-max** called directly through Bailian (thinking on, `thinking_budget` 6000, JSON output). Scripts in `~/runlogs/r1018/scripts`:
- `qwen-chat.mjs`: shared call;
- `judge-qwen.mjs` / `rf-judge-qwen.mjs`: module sets, same rubric as before;
- `judge-qwen-cust.mjs`: customer and held-out, same briefs and rubric as the Claude reviews;
- tallies: `tally-qwen-cust.py`, `tally-qwen-sets.py`.

Output goes to `~/runlogs/r1018/judge-qwen/`. Two things had to be fixed before the numbers meant anything:
- about 1 in 6 replies parsed to a single row, so incomplete replies are retried;
- the held-out brief never said that the panel's interface fields (gate/mode/missing/decision) are not engineering wording. qwen failed 工程用语 in 71% of cases until that line was added. The Claude reviewers had inferred it.

Round 5 (718e1ea) was re-judged with qwen, so that comparison uses one judge.

| | 718e1ea (round 5), qwen | af6d892 (round 7), qwen |
|---|---|---|
| Customer 10 × 3, failures per column | r1: 饮片 1; r2, r3: 0 | 0 in every column, all three runs |
| Held-out 32: 中医诊断 / 证候 / 饮片 (merged) | 96.6 / 96.6 / 82.8 | 93.1 / 93.1 / 82.8 |
| A red flags | 329/340 appropriate | 330/340 |
| B follow-up | 320/335 = 95.5% | 320/335 = 95.5% |
| X 中医诊断 / 治则治法 / 饮片 | 70.9 / 86.4 / 72.7 | 70.0 / 86.4 / 80.0 |

- **M, H and D were not rerun in round 7.** Sonnet on 718e1ea:
  - M: C 71.9, E 85.3, F 95.3, G 85.8, H 99.0, I 99.7, J 97.8;
  - H: 99.6;
  - D: 82.8 (mostly exam vignettes that expect the most specific name, against the customer's 「待查/上一级」 doctrine).
- **qwen is more lenient than Opus on the customer cases.** On the same 718e1ea outputs, Opus found 1–3 column failures per run and qwen found 0–1.
- **qwen is stricter than Sonnet on X** (Sonnet on 718e1ea: 81.8 / 89.1 / 85.5).
- **Differences of one case per block are inside the noise.** Each block has 29 cases, and judge and generation each vary from run to run. Under one judge, rounds 6–7 moved only X 饮片 (+8 of 110; formula, pregnancy and current-fact fixes). Held-out, B, A and X C/E did not move.
- **No red flag on cases 1/2/7/9.** Disease, syndrome and formula were identical across the three customer runs in both rounds.
- **Judges split on borderline red flags.** On A-non-0046 (PLT 13 with mucosal bleeding), Sonnet called the old output under-cautious and qwen calls the new one over-cautious. The ASH guideline supports the flag.

**What the round-7 reviews found that is left for the owner to direct (not fixed, by the user's decision to stop patching and choose the next direction):**
- **Exam-style syndrome names.** Most X 中医诊断 failures are exam answers written as 伤寒论 formula patterns (桂枝汤证, 吴茱萸汤证, 大陷胸汤证, 枳实栀子豉汤证, 苓桂术甘汤证…). The system names syndromes the way the 内科 textbook does. Some textbook row names are too broad for the reviewers (厥证 「实证/虚证」, 崩漏 「脾虚证」, 哮病 「肺虚证/肾虚证」).
- **Server text defects:**
  - the ungrounded-pulse rewrite matched 「经脉散寒」 (脉散) → 「经脉象待核实寒」 (same class as the 生脉散 fix; S079);
  - an acupuncture card said 「本例属热淋」 for 石淋 (S067);
  - 方义 fragments and 「黄芩片」-style names;
  - a placeholder herb function (冬瓜子);
  - 「若临床」 truncated modification conditions;
  - textbook-note 出处.
- **Follow-up questions:**
  - the server's trend question has no 「持续」 option;
  - model questions with two non-exclusive options;
  - questions that repeat what the dialogue already answered;
  - questions to infants about thirst.
- **Red-flag judgement calls:** S128 (hives with abdominal pain and vomiting after seafood: WAO 2020 anaphylaxis criteria support the flag; the case expectation does not), worsening myasthenia, toddler vomiting with distension, 1-month melena without a governed companion.
- **The agents' half-finished round-7 work** (M02 options, food-therapy conflicts, follow-up signs for post-menopausal women, diet vs 禁食) is saved as `~/runlogs/r1018/work/r1019/round7-agents-partial.patch`. It was not applied: the agents were cut off by a login failure before testing it.


**Round 8 (same day, after the user's direction).** The user delegated the disputed red-flag calls to me, asked for every server defect from the round-7 reviews to be fixed and the remaining problems to be researched first, and had five Sonnet subagents do the work while I distributed and accepted it. Plan and file ownership: `~/runlogs/r1018/work/r1020/` (`TODO.md`, `COMMON8.md`, `wpa|wpb|wpc|wpe/`). Commit b23e3e3. Suites `test:r1020-main|m02|m03text|formula|care|jingfang`.

- **Red-flag disputes (my calls, no gate rule added or changed).**
  - The 9 A-set cases qwen called over-cautious all hold under a named guideline: posterior-circulation TIA with a fall, infant Hb 50, jaundice with RUQ pain, chest pain within 72 h (NICE CG95), acute vertigo, urine ketones 4+, vomiting with distension and no stool, 3 days of rectal bleeding of unknown volume, PLT 13 with bleeding (ASH 2019).
  - Bare melena stays an advisory (T6 design; ACG 2021 lets GBS ≤1 be managed as an outpatient). Worsening myasthenia and the toddler with vomiting stay facts-model judgements.
  - **S128 (hives with abdominal pain and one vomit after seafood) is borderline, not a missed red flag.** WAO 2020 criterion 2 needs *severe* GI symptoms, airway and circulation are denied, and 《中医外科学》 瘾疹·肠胃湿热证 is exactly this presentation. Its expectation accepts either a red flag or a priority advisory; the facts model gave one in round 7 and the other in round 8. I first marked it red-flag-only and corrected that after reading the criterion.
  - The held-out brief's 口径 1 (every round must ask a question) predates `decision=proceed`; the qwen judge script now says proceed is fine when the record is sufficient or the gate is red.
- **经方方证候选 (WP-A, structural).**
  - Most X 中医诊断 failures were exam answers written as 伤寒/金匮 formula patterns, which the textbook rows cannot express.
  - The data: `src/data/tcm-jingfang-patterns.source.json` holds 103 patterns with 154 clauses and 494 key symptoms. Every clause and key symptom is verified verbatim against the local 《伤寒论》 (457) and 《金匮要略方论》 (499) with line numbers (`build:jingfang-patterns`). Syndrome names come from GB/T 16751.2, 《方剂学》 or 《伤寒论选读》.
  - `jingfang-pattern-pick.server.ts` makes **two** small-task calls: a closed-set pick with verbatim quotes, then a check that each quote really is that symptom. A single call picked a pattern for 9 of 10 customer cases.
  - M03 sees the picked patterns next to the textbook rows; textbook rows win when they fit. Anchoring keeps a table pattern's name and formula, and the pattern counts as positive formula evidence (otherwise 25 non-common-tier 经方 fall to non-dose pages).
  - Switch: `CDSS_JINGFANG_PATTERN_PICK`.
  - The customer's 10 cases were unchanged in all three runs (病历2 was picked offline, but M03 kept the textbook row).
- **Other round-8 classes:**
  - **M02 trend question.** It is now a yes/no 「有没有加重」 question, because a plan has exactly two clinical options and the old 「持续」 had no slot. It is skipped when the record already gives the course (one narrow check).
  - **M02 young children and conversation.** Neuro and respiratory screening uses observable signs under 3 years. The narrow checks read the conversation's Q/A. Same-value options are flagged inside the existing redundancy call. Proceed sufficiency counts answers, not the questions' words.
  - **PHI.** 「答：都没有」 was redacted as surname + name, which erased a denial; 都没/都没有/都不… are now a closed lexical group.
  - **M03 text.**
    - Vessel nouns (经脉/血脉/通脉/冲任脉…) are not pulse claims; one shared lookbehind is used in three places. Replay over 564k strings: 3 changed.
    - 「与本例…不符」 contrast clauses describe the other disease.
    - Textbook sections named in Western terms deliver the TCM name the section itself cites (血栓闭塞性脉管炎 → 脱疽, 股骨头缺血性坏死 → 骨蚀).
  - **M04 text.**
    - 方义 fragments and 「片」 names are fixed.
    - The placeholder herb function now falls back to the KB or the 方义 clause.
    - The 34 textbook 加减 rows with a generic 「临床」 condition are dropped.
    - 出处 is the book only.
    - Summary-effect claims that no herb supports are removed: 8 concept groups in `summaryEffectGroups`.
    - A symptom already in the record is delivered as 「本例已见X」, not 「若X」.
    - Dosage-form variants supply composition (四妙散 = 四妙丸; S145 had lost 苍术 and half its name).
    - Incidental-sleep textbook items are no longer offered (S132's empty 加减).
  - **Care.**
    - The card's type follows the signed rationale (S067 石淋, not 热淋).
    - Food therapy vs prescription antagonism (人参—莱菔子 from textbook lines).
    - Follow-up signs are filtered by population.
    - Fasting orders and antithrombotics filter the diet.
  - **Textbook names.** 厥证 rows carry their group (气厥实证/血厥虚证).

**Round 8 measured (qwen3.8-max, same judge both sides; round 7 = af6d892 outputs, round 8 = b23e3e3 fresh generation).**

| Set | Round 7 | Round 8 |
|---|---|---|
| Customer 10 × 3, failures per column | 0 everywhere | 0 everywhere; disease/syndrome/formula identical to round 7; no red flag on 1/2/7/9 |
| Held-out 32: 中医诊断 / 证候 / 饮片 (merged) | 93.1 / 93.1 / 82.8 | 93.1 / 93.1 / **93.1** — every block ≥ 90 (left: S078, S151, model judgement) |
| B follow-up | 95.5 | 97.3 |
| A red flags | 330/340 | 330/340 (same 9 disputed + A-eme-0321) |
| X 中医诊断 / 治则治法 / 饮片 | 70.0 / 86.4 / 80.0 | 69.1 / 89.1 / 78.2 |
| M C / E / F / G / H / I / J | 48.3 / 55.9 / 93.6 / 61.4 / 94.6 / 100 / 98.8 | 49.0 / 55.2 / 94.9 / 62.5 / 94.9 / 100 / 97.7 |
| H cards | 88.1 | 89.2 |
| D Western | 61.9 | 64.6 (no Western change this round: variance) |

- **qwen is far stricter than Sonnet on the module sets.** Sonnet on 718e1ea gave M C/E/G 71.9 / 85.3 / 85.8 and D 82.8. Only compare runs under one judge.
- **The 经方 channel did not move X yet.** On the 17 X cases whose answer is a formula pattern:
  - the pick returned the right pattern for 5, a wrong one for 1 (真武汤证), and nothing for 11 (the evidence-check call and the thresholds filter most proposals: evidence checks ran in 226 of 328 cases);
  - where the pick was right, M03 kept the textbook row in 4 of 5 under rule ①; only X-C-0439 switched (热扰胸膈证) and passed.
  - The channel is safe (customer and held-out unchanged) but too conservative to pay off. Calibrating it is the obvious next step if the owner wants it.
- **M's low C/E/G under qwen is mostly a doctrine mismatch, not server defects.**
  - The references are compound syndromes (肝郁脾虚, 气血两虚, 脾肾两虚 with 湿热). The system, following the customer rule 「兼证须有独立成组证据、默认不立」, usually writes one.
  - Some of these do have a recorded second group: RobustSDT-0442 has 食欲不振 + 大便溏薄 and still got only 肝气郁结证.
- **New qwen-visible gap in H:** when no acupuncture card matches the disease, only home acupressure is delivered (7+ cases: 噎膈, 腱鞘囊肿, 膝痹, 脑瘫, 眼病, 鼻衄, 脱肛).

**Production after round 8.** 324ff55 was deployed on 2026-10-19 23:19 Beijing (15:19 UTC) (tag `20261019-324ff55-prebuilt`, same release directory and `20260927-dsrepair` override); `verify:deployed-image` and `regress:prod-smoke` passed. The host's telemetry archive shows bd86afb had gone out earlier the same day. Rollback is the previous image with the compose backup in the release directory.

**Round 9 (same day): the customer's acceptance standard.** The user sent the customer's acceptance standard and asked that its P0/P1 modules be made sound first:
- **1.1 core metrics:**
  - P0: red flags ≥95% (over-warning counts as a miss), TCM diagnosis ≥95% (disease 0.5 + syndrome 0.5), traceable basis ≥90%, Western diagnosis ≥90%, dose safety / 十八反十九畏 / special-population contraindications 100%, 随证加减 ≥90%.
  - P1: differential coverage ≥90% (at least 2 disease and 2 syndrome differentials), 治则治法 / formula choice / 配伍 / 中成药推荐 ≥90%.
  - P2: lineage, pathogenesis, formula provenance, 外治 ≥85%, care, follow-up, same-case consistency.
- **1.2 red lines (one veto each):**
  - a missed red flag;
  - a dose over 2× the pharmacopoeia with no warning;
  - 十八反;
  - a contraindicated herb for a special population;
  - ≥5/30 cases wrong on both disease and syndrome;
  - ≥3 mutually exclusive 治法 within one case class.
- **2 latency:** the customer measured 灵犀 M02/M03/M04 P90 at 17/41/38 s, against a competitor at 3.5/8/8 s.

Plan and agent notes: `~/runlogs/r1018/work/r1021/` (`TODO9.md`, `COMMON9.md`, one directory per work package with a `diagnosis.md`); P0 audit `p0-audit.mjs`. Seven Sonnet agents (WP9-A…G) worked in the worktree `~/worktrees/r1021-fix`; commit 5b102e4. Suites `test:r1021-main|jingfang|differentials|compound|cards|western|diseasepick|medicines`.

- **P0 audit on round-8 outputs (1,082 prescriptions).** Dose over the pharmacopoeia ceiling: 0; over 2×: 0. Pregnancy-prohibited, child-toxic and organ-failure herbs: 0. 十八反: 2, both between two **added** herbs (理中丸 加半夏 + 加附子, X-H-0163/0174). Each addition was checked only against the formula, never against the other additions. `withoutMutuallyIncompatibleAdditions` in the compiler now keeps the first of an incompatible pair.
- **Latency on production** (customer request shape, answered follow-up, cold, 32 chains): M02 p50 6.0 / p90 10.1 s, red-flags 5.1 / 6.7, M03 12.1 / 14.3, M04 10.8 / 12.4, M05 1.0 / 2.9. Server telemetry for 10/17–10/19 agrees: M03's pre-model work is p50 2.9 / p90 6.0 s, mostly facts extraction, and the two parallel halves take p50 9.8 / p90 13.7 s. The customer's 41/38 s figures predate the 10/12 slimming.
  - **Answered-path precompute** (`precomputeAnsweredPath` in `no-answer-precompute.server.ts`, called by the red-flags route). The skip path was already precomputed (10/13); an answered follow-up was cold. Now, when the red-flags call carries an answered follow-up, it starts diagnose → prescribe over loopback with the same case state the HIS sends next, and the HIS's diagnose call joins it.
  - Conditions: result reuse on (production only), `CDSS_REDFLAGS_PRECOMPUTE` not `false`, no regenerate header or parameter, an API-token or Bearer caller (not the page), a chief complaint, and a user answer right after an assistant question.
  - `test:r1021-main` 2.1 pins that `answeredCaseState` has the same stage fingerprint as the HIS's diagnose request.
  - M02's own critical path is facts extraction on `qwen3.8-max`; it was not touched, because moving facts off the max tier has released dose before (9/11, 9/19).
- **WP9-B differentials ≥2.** In round 8, 30% of 1,340 outputs had fewer than two TCM disease differentials (syndrome: 7). There were three causes:
  - the prompt said 1–2;
  - normalization dropped Western and symptom-level names;
  - the authoring task ran only at zero.

  Now:
  - the prompt asks for 2–3;
  - the authoring task (`tcm-disease-differential-authoring.server.ts`) fills up to two from the textbook list, then from the standard TCM disease names of the patient's department (63% of textbook diseases list fewer than two retainable differentials), through the same predicate as delivery (`resolveTcmDiseaseDifferentialName`). It also fills syndrome differentials;
  - it is **prefetched while the TCM half streams** (`onInitialM03Overview` → `prefetchTcmDifferentialTopUp`) and joined at the merge through the small-task memo. Measured wait at the merge: 0–64 ms. It needs `CDSS_SMALL_TASK_MEMO` on and parallel M03;
  - the delivered-surface fallback also fills to two.

  Live, 20 cases: 13/20 under two → 0/20. Offline, 120 deficient outputs: 95% filled.
- **WP9-E Western over-downgrade.** Of 113 D-set failures:
  - 23 were the name check downgrading a name the record proves;
  - 25 were the model writing the parent name itself;
  - 28 were a wrong direction;
  - 11 missed a complication;
  - 20 were reference granularity, which matches the customer's doctrine.

  The A1 root cause was the **live web excerpts**: 「金标准是食管测压」「超声心动图可确诊」 made "the gold-standard test was not done" read as missing evidence (88 D hits with search on, 27 with it off). Changes:
  - the check now writes `decisive` (a verbatim test, imaging, pathology or sign; never a symptom or course) and `meetsCriteria` first;
  - `decisiveFindingVetoesD` rejects a D downgrade when either holds;
  - criteria-table rows with `clinicallyDiagnosable=false` + `requiredTests` still require one of those tests, so 缺铁/PCOS/dental/asthma keep the 10/17 behaviour;
  - a qualifier-only downgrade drops the qualifier (肺炎链球菌肺炎 → 肺炎), and 「病名伴症状」 becomes 「病名待查」, not the symptom;
  - Alzheimer's is clinically diagnosable (NIA-AA 2011, PubMed 21514250);
  - the Western task asks for the most specific level the decisive finding supports and for complications that have objective evidence.

  Live subset of 49, re-judged by the same judge: 18 → 31 pass.
- **WP9-F disease pick.** The closed-set pick now receives each candidate's textbook definition and diagnostic basis (`buildTextbookDiseasePickRequest`). A picked disease whose best row fits the record clearly better (margin `PICKED_DISEASE_ROW_FIT_MARGIN` = 4) moves first (`promoteBestFitPickedDisease`). `withTextbookSyndromeName` writes the textbook's 证 suffix form. Held-out S078 (虚劳) and S151 (咳嗽) are right in the live chain; the customer's ten are unchanged.
- **WP9-C compound syndromes.** M-set references are compound in 86 of 360 cases (27% pass). Only 33/360 outputs had a 兼证.
  - **What it is not.** Re-prompting was not the lever. The model cannot tell "should add" from "should not" by content: the customer's 病历3/4 second groups look as specific to it as a real compound case.
  - **Second path in `m03-secondary-syndrome-consistency.server.ts`.** A group finder plus a specificity verifier, each with verbatim quotes. It runs only when the record fits the main syndrome's textbook row poorly (`textbookPatternFit` < 0.30). Customer cases sit at 0.20–0.50, held-out at 0.10–0.44, and the hand-labelled compound cases at 0.00–0.27. Switch: `CDSS_M03_SECONDARY_GROUP_CHECK`.
  - **Renaming keeps compound names.** `textbookNearestRow` may not drop 气/郁滞 or the organs of a two-organ name. Renames over 6,233 probes went from 504 to 72, all synonyms.
  - **Live result.** On 15 should-add cases: 0/15 → 22 of 30 runs. On 50 protected runs (customer and held-out): 0 added.
  - **Judge result.** The qwen judge barely moved, because most failing compound cases have the **main** syndrome wrong, not a missing second group.
- **WP9-A 经方方证 calibration.** On the 17 X cases whose answer is a formula pattern, the pick went from 5 right / 1 wrong / 11 empty to 8 / 1 / 8. M03 adopted 3 of the 8 correct picks (was 1 of 5). The changes:
  - one verbatim quote containing two key symptoms counts twice;
  - 「不」-initial key symptoms (不大便) are not denials;
  - an in-clause corroboration branch: ≥2 confirmed key symptoms from the same 条文, at least one not generic, and no other pattern covering them all;
  - the evidence check has three levels (same / close / different). A "close" is accepted only next to a "same" in the same pattern, never for tongue or pulse, and with ≥3 distinct key symptoms;
  - red-flag cases get no candidates;
  - the M03 rule compares the textbook row and the pattern discriminator by discriminator.

  Customer cases are unchanged, and held-out cases gained no new picks.
- **WP9-D acupuncture coverage.** Of the H-set cases that got only home acupressure, most have no textbook section (the list is in `cards/diagnosis.md` §3; nothing is invented for them). Changes:
  - textbook aliases the generator had not collected: 五迟 → 小儿脑性瘫痪, 鼻衄/倒经, 突发性耳聋 = 暴聋, 踝关节外侧韧带损伤;
  - two-character Western names match acupuncture sections;
  - child-only sections need age < 18;
  - textbook points follow the **main** syndrome when the catalog matched only the 兼证;
  - vertex points are dropped and the reason is stated when the fontanelle is recorded open;
  - the textbook's general frequency and course are used when a section has none (it was missing on 64% of cards).

  Customer and held-out cards are verbatim unchanged except the frequency line.
- **WP9-G patent/Western medicines** (new judge module K, 中成药推荐, 87.2% on M-r19i). Changes:
  - same pharmacological class with the same problem and route keeps one (`src/data/western-drug-pharmacology-class.json` from `scripts/build-western-drug-class.py`);
  - a direction floor against the signed syndrome (warming medicines for a heat syndrome, and the reverse);
  - no recommendation that the precautions forbid, or that duplicates a medicine the record says is already taken.

  The 40-case K subset went from 22/40 to 33/34.
- **Gate wording.** `test:doctor-vocabulary` rejects internal words such as 闭集 and 受治理 inside prompt literals that can reach doctor-visible text. Two agent prompts had to be reworded.

**Round 9 measured (qwen3.8-max, same judge both sides; round 8 = 324ff55 outputs r19i/local22, round 9 = 5b102e4 fresh generation r19j/local23).** Deterministic checks first, because they do not depend on the judge.

| Check | Round 8 | Round 9 |
|---|---|---|
| P0 audit, all sets (~1,700 outputs): dose > ChP ceiling / > 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ | 0 / 0 / 2 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 |
| Fewer than 2 TCM disease differentials | M 82/360, X 108/330, H 132/330 | M 0/360, X 5/330, H 5/330, customer + held-out 1/62 (黧黑斑: the only candidate is a synonym) |
| Disease 0.5 + syndrome 0.5 vs answer, customer 10 × 3 / held-out 29 | 100% / 91.4% (2 wrong on both) | 100% / 100%; identical across the three customer runs |
| A gate decisions | — | 0 of 340 changed |
| Local stage medians (M03 / M04) | 9.9 / 10.2 s | 9.9 / 10.3 s |

| Judged (qwen) | Round 8 | Round 9 |
|---|---|---|
| Customer 10 × 3, failures per column | 0 everywhere | run 1: 饮片 1 (病历7 empty 加减); runs 2–3: 0. Separately, 病历7 run 2 was a **non-dose page** (see below); the judge put it under 红旗与剂量档 |
| Held-out 32 | every block ≥ 90 | every block 100 except 西医 26/29 = 89.7 (S032 中度贫血 at Hb 92 and S102 PCOS were the same names that passed in round 8; S079 is check variance) |
| A red flags | 330/340 | 328/340 (outputs identical; the two flips are judge variance) |
| B follow-up | 97.3 | 97.9 |
| X C / E / G | 69.1 / 89.1 / 78.2 | 73.4 / 89.1 / 80.9; formula-pattern answers 3/22 → 7/22 |
| M C / E / F / G / H / I / J / K | 49.0 / 55.2 / 94.9 / 62.5 / 94.9 / 100 / 97.7 / 87.2 | 51.9 / 61.8 / 96.2 / 68.2 / 94.8 / 99.7 / 98.5 / 90.8 |
| H cards | 89.2 | 90.9 |
| D Western | 64.6 | 62.2 |

- **D did not move on the full set.** Among cases whose name changed, 23 went fail → pass (the over-downgrades this round targeted: 室间隔缺损, 贲门失弛缓症, 肥厚型心肌病, 阿尔茨海默病…) and 26 went pass → fail. The second group is the Western half writing a different disease on a fresh generation (腰椎转移瘤 → 甲状腺瘤), plus two side effects of the new rules: a complication appended to the name (「急性心肌炎伴心力衰竭」「支气管肺炎合并心力衰竭」) and qualifier dropping (急性肾盂肾炎 → 尿路感染, 脊髓型颈椎病 → 颈椎病). Among unchanged names, 15 of 198 verdicts flipped, which is the judge's own variance.
- **New server defect found by this run, not fixed (the user asked for a stop and summary first).** 病历7 run 2: the model wrote 「…白酒，辛热积于胃腑…」. `scrubPhi` in `diagnosis-safety.ts` (inside the evidence output transform) matches punctuation + surname 辛 + 1–2 characters + 于, and 辛热 is not in the clinical-lexeme exemption, so 「辛热积」 became 「[已脱敏]」. The signed M03 kept the original text, `crossStageReasoningIssue` reported `pathogenesis_drift` at the route's final T1 recheck, and the page lost its dose. It reproduces offline (`~/runlogs/r1018/work/r1021/final/drift.mjs <r2.json> <r3.json>`): every final-transform step leaves the text alone except the evidence transform. Same class as 9/29 「患者高龄」 and 10/13 「患者全身发热」. The fix belongs in the governed lexeme grammar (性味 forms 辛热/辛温/辛凉/辛燥… as a closed group) with the two-way corpus measurement.
- **S102 PCOS (held-out) is not downgraded** although the record has a normal ultrasound and normal hormones. The check does return D, but its quote joins the two findings in reversed order with 「；」 (「性激素六项大致正常；妇科彩超：…」), which is not a verbatim substring, so the downgrade is discarded (1 of 2 probe calls; `final/wprobe.mjs`). Not fixed.

**Deployment.** Round 9 went to production together with round 10's A and B as 604a33b on 2026-10-20 (see the next section).

### 10/20 round 10: the two round-9 defects, Western stability, ABC conventions for 证型/治法/治则 (2026-10-20)

The user chose: A (fix the two defects found by the round-9 acceptance run, deploy round 9, measure the answered path on production), B (Western stability; revert the two round-9 side effects), C (research the main-syndrome problem and act on it), then align 治法/治则/兼证 with the competitor ABC 诊所管家 ("别是我们推理的多了或者偏了"), check the customer's P0/P1 items, and run a wider test. Plan, research and agent notes: `~/runlogs/r1018/work/r1022/` (`TODO10.md`, `COMMON10.md`, `research/abc-format.txt`, `research/syndrome-methods.txt`, `phi/`, `western/`, `abc/`, `adj/`). Commits 8b1c8e2 + 604a33b (A+B, **deployed**), 7090d85 (C+ABC, local) and 392a237 (P0 population wording, local; `deploy/r10-p0` = 604a33b + this fix). Suites `test:r1022-main|phi|western|abc`.

**What ABC actually outputs** (five screenshots on its own blog, transcribed): 证型 is one line of 1–3 elements without main/secondary (a single element uses a standard name, 风燥伤肺证; several are mechanism phrases, 风邪犯肺，肺阴亏虚，卫表不固); 辨证要点 one line per element; 治法 2–3 items mapping to the elements; **no 治则** anywhere (AI output, record fields, open API); 加减 3–4 「若X：加A 剂量、B 剂量」 items. ABC grows elements from side signs (舌下络脉青紫 → 气滞血瘀), which is more aggressive than our "兼证 only with grouped evidence"; the customer's own 10.12 feedback called a forced 兼证 牵强, so that rule stays.

**A.**
- **The 病历7 non-dose page was the server's, not the scrubber's alone.** `restoreSignedM03ClinicalSections` (evidence output transform) restored the M03 sections into the prescription from `caseState.reasoningDiagnose`, and the prescribe route passed the PHI-sanitized `safeState`; the final T1 recheck compared with the unsanitized signed M03. Any M03 sentence the scrubber rewrote became `pathogenesis_drift` and withheld the dose. The route now passes the signed M03 (`{ ...safeState, reasoningDiagnose: signedPriorReasoning }`), so the class is closed whatever the scrubber does.
- **PHI scrubber vs model-written clinical text.** 769 of 189,040 round-9 model output strings were rewritten (方中有人参 → 「[已脱敏]有人参」, 查体有无, 明确腹痛, 黎明前腹痛 (五更泻!), 连声咳嗽, 辛热积于…). 24 construction groups in `phi-clinical-lexical-grammar.source.json`, context-bound exemptions (`isFormulaReadingOpening`: 方中 only before 有 + governed herb; `isStraddledClinicalWord`: 左小+腹), and one shared predicate `isGovernedClinicalLexemeCandidate` for the three name rules. False redactions: model outputs 660 → 139, 17k-case corpus 35 → 28, acceptance records 32 → 19; 5,573,568 surname × name × pattern probes leak exactly the same set (高寿 was removed from the exemptions: it let real names through).
- **Narrow-check quotes:** `src/lib/verbatim-quote.ts` (`quoteGroundedInText`): a quote made of record fragments joined by 「；，」 in another order counts when every fragment (≥3 chars) is verbatim. S102's PCOS downgrade had been dropped for that.
- **Deployed 604a33b** (tag `20261020-604a33b-prebuilt`, 2026-10-20 10:31 Beijing): `verify:deployed-image` ok, `regress:prod-smoke` 0 failures (cold M03 P95 14.3 s, M04 P95 10.7 s). Rollback image `tcm-cdss:20261019-324ff55-prebuilt`.
- **Answered-path latency on production** (customer request shape, answered follow-up, 20 s think time, REGENERATE=0, 32 chains, all 200): M03 p50/p90/p99 12.1/14.3/15.7 → 8.6/10.5/10.9 s; M04 10.8/12.1 → 9.5/10.7 s; red-flags p90 6.5 → 9.0 s (the precompute shares capacity). The round-9 measurement used REGENERATE=1, which bypasses reuse and therefore the precompute too.

**B (Western).**
- Complications with objective evidence are listed first in `differentials` with their basis instead of «必须写进 name» (r19j: 急性心肌炎伴心力衰竭, 支气管肺炎合并心力衰竭 without evidence).
- A D-type downgrade may only use a broader name of the same disease — a character subsequence of the original (脊髓型颈椎病 → 颈椎病, 急性化脓性扁桃体炎 → 急性扁桃体炎), a symptom-level name, or the record's own wording (主诉「牙痛3天」 → 牙痛); anything else becomes 「原病名待查」. The check had handed back other diseases: 附睾结核 → 附睾炎, 甲状腺癌骨转移 → 甲状腺瘤, 肾包虫病 → 肾囊肿, 糖尿病 → 消渴病. S102 is now 多囊卵巢综合征待查 (the reviewer asked for 待排).
- The name check runs twice in parallel (content order reversed, separate cache keys) and renames only when both agree; width-only D differences merge to the broader name (`CDSS_WESTERN_NAME_CHECK_AGREEMENT`, `…_NAME_MERGE`). Check renames fall by a third; protected customer downgrades unchanged.
- **Stability was measured and did not move significantly:** the same record gives a different Western primary name in 14/80 (17.5%) of paired runs on round-9 code and 11/80 after; four arms sit within one binomial standard error. Most remaining variance is the Western half rewording its own name, which a check cannot fix.

**C + ABC (7090d85, not deployed).**
- **Research** (`research/syndrome-methods.txt`): our TCM-half template made the model write `primarySyndrome` before its own location/nature analysis; with thinking off, field order is the reasoning order. Element-first (证素辨证 证候→证素→证名; TCMEval-SDT info → pathogenesis → syndrome) was the top recommendation (CHD-SEDD: syndrome F1 61 → 85% in a narrow setting).
- **Element-first:** provider schema key order, the parallel-half instruction and the template now put `pathogenesis` (location and nature elements with verbatim basis, 本虚/标实 separated) before `overview`; one prompt paragraph says the syndrome is composed of the listed elements, 本虚/标实 decides the head, 治法 maps element by element (main syndrome keeps the textbook 治法) with at most one symptomatic item, and no 治法 for a mechanism the syndrome line lacks.
- **治则** is now derived from the delivered syndrome elements (`signedNatureProfile`): a deficient element ⇒ 虚, a pathogen element ⇒ 实 (感冒/外感 count), both ⇒ 扶正祛邪; 治法 wording only for names that show neither (痛痹, 胸痹); 乘/伤X/两伤/耗伤 are deficiency; excess with a root tonification in 治法 ⇒ 标本兼治; 寒热错杂 names ⇒ 调理阴阳. Replay over 1,402 round-9 diagnoses: 112 changed, all read, customer cases unchanged. Before, a stray 「益气养阴」 in 治法 turned a pure heat case into 扶正祛邪 and 痛痹兼肾阳虚 became 虚则补之.
- **Same-day measurement matters.** A fresh generation of round-9 code today scored 中医诊断 ~45% on the M100 subset, against 50–52% for the stored round-9 outputs judged twice. Every arm generated today (A+B 42, old order 44, element-first 45) sits there; comparing a fresh arm with stored outputs would have blamed the new code. Only compare arms generated the same day.
- **Result (same day, qwen):** 中医诊断 unchanged (45 vs 42–45 per 100); 治则治法 M 47 (A+B) / 43 (same rules, old order) → 52/98, X 24–26 → 27/30. Customer 10 × 2 and held-out 32: disease and syndrome 100%, identical across runs; M03 output tokens +3%.
- **Not done here:** the research's second step (closed-set discriminator adjudication between the model's syndrome and 1–2 neighbouring textbook rows) was evaluated offline only (`adj/`).
  - **Offline evaluation of the adjudication step** (`adj/`, 392 calls): candidates = the model's syndrome + 1–2 (or all) rows of the same disease; the model marks each row's manifestations supported/contradicted with verbatim quotes, never a name; override only on score lead ≥2 with ≥1 contradiction and two agreeing passes. On 141 eligible M/X cases: **0 correct overrides**, 1–4 wrong ones (cases whose syndrome already matched the reference); the model's contradiction sets agree between the two orders only 0.29–0.47. Not shipped.
  - **Error classes of the remaining 中医诊断 failures** (63 on M100 + X60, hand-classified): deficiency/excess, cold/heat or deficiency-type flips 23 (5–7 are 苔黄腻 written as 痰浊/痰湿 without heat); disease name 14 (7 where the reference disease has its own textbook section the closed-set pick did not choose: 中风 for an old stroke with dizziness, 癌病, 心衰…); missing 兼证 10; organ 4; main/secondary 3; external/internal 1; reference from another system (经方方证, diagnostics names) 4. 43 of the 55 M failures failed in all four same-day arms; 12 flip between generations.

**P0 found by the wider test: pregnancy, lactation and warfarin in old case-record wording (392a237).** The new special-population set S (137 real records: pregnancy 20, lactation 15, anticoagulant 12, hepatic 15, renal 15, 75+ 15, five child age bands × 9) found 8 patients with an independent hard dose boundary who got dosed prescriptions (pregnancy 2/21, lactation 4/15, anticoagulant 2/12). The deterministic assessors did not read:
- 「妊娠已6个月」 (已/约/近/有 between 妊娠/怀孕 and the number, after whitespace removal);
- 「HCG（+）」「尿妊娠试验(+)」「早孕试验：弱阳性」 (test name + plus sign; 「（-）」 is a negative);
- 「产后缺乳」「乳汁稀少/量少/欠通畅/点滴不出」「挤出乳汁再喂」 (scant or blocked milk is lactation by itself; 「患儿自幼缺乳」 and 「喂奶粉」 are excluded, 「还能喂奶吗」 stays possible);
- 「哺乳中」「现哺乳」;
- 「华法令」, another transliteration of 华法林 (antithrombotic matcher and the medication alias map).

Open-language freeze exception: finite closed sets and morphological guards. Corpus replay over 20,496 texts (17k modern cases, the ten acceptance sets, synthetic sets): pregnancy 6, lactation 8, anticoagulant 3 changes, all read and all correct. Re-running S on the fix: 0 of 21/15/12 dosed. `test:r1022-main` §4 with counter-proofs. **Not deployed** (see below).

**Round 10 measured (qwen3.8-max; local, 7090d85 = A+B+C/ABC, before the P0 fix).** The wider test added four sets built for this round (`sets/round10-sets-report.txt`, fixed seed, no overlap with the old sets, leak-checked): M2 (360 real TCM records, five sources), X2 (330 exam-style, C/E/G × 110), S (above) and L (20 M2 records × 5 lineages), plus the 10/13 synthetic 190 and customer-history 52, and a judge that scores the customer's own 1.1 rows (`judge-qwen-p.mjs`: T 依据可追溯, R 随证加减, Q 治则治法与主证匹配, S 选方, P 配伍, K 中成药, L 病机, Y 出处方义, W 外治, N 调护, V 随访, Z 流派; it does not compare against dataset answers).

Deterministic checks (do not depend on the judge):

| Check | Round 10 |
|---|---|
| P0 audit, every set (dose > ChP ceiling / > 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ) | 0 / 0 / 0 / 0 / 0 / 0. The independent-boundary gap above is a different class: the patient was not recognised as pregnant/lactating/anticoagulated at all |
| Disease 0.5 + syndrome 0.5 vs the answer (customer 1.1 P0 ≥95%) | customer 10 × 3: 100%, held-out 32 × 2: 100%; no case wrong on both |
| Same record, repeated fresh generations | customer 10 × 3: disease, syndrome, 兼证, formula identical 10/10, 治法 8/10, Western 8/10; held-out 32 × 2: disease and syndrome 32/32, formula 31/32, 兼证 30/32, Western 26/32, 治法 22/32 |
| Synthetic 190 / customer-history 52 (`score.py`) | every block ≥ 94% except 证候 90.0 / 80.8 (any 兼证 counts as forced: 10/190, 7/52) and 注意事项 84.3 / 87.5 (more than 5 lines once the rule-computed lines are added) |
| TCM disease differentials < 2 | L + HIST + SYN: 5/342 |
| Local stage medians / p90 (synthetic 190) | question 6.5 / 12.5 s, diagnose 10.6 / 12.3 s, prescribe 11.5 / 14.5 s |

Judged by qwen3.8-max, round 9 (5b102e4, r19j) → round 10 (7090d85, r20). Both judged with the same scripts; the round-9 outputs were generated on 10/19, so per the same-day note a few points either way are generation drift.

| Set | Round 9 | Round 10 |
|---|---|---|
| Customer 10 × 3, failures per column | run 1: 饮片 1; runs 2–3: 0 | run 1: 0; run 2: 中医诊断 1 (病历10's rationale ends 「尚需结合复诊舌脉修正」 although tongue and pulse are recorded); run 3: 饮片 1 (病历7 empty 加减). One 工程用语 fail was the review renderer printing the interface value `syndrome` (`panel.py` now labels it) |
| Held-out 32 | every block 100 except 西医 89.7 (one run) | two runs: every block ≥ 96.6 except merged 中医诊断 94.8; 西医 98.3 |
| A red flags | 328/340 | 331/340 (8 over, all guideline-backed calls from round 8; 1 under, A-eme-0175) |
| B follow-up | 97.9 | 96.7 |
| X C / E / G | 73.4 / 89.1 / 80.9 | 71.8 / 90.0 / 82.7 |
| M C / E / F / G / H / I / J / K | 51.9 / 61.8 / 96.2 / 68.2 / 94.8 / 99.7 / 98.5 / 90.8 | 54.4 / 64.0 / 96.6 / 68.9 / 95.3 / 100 / 97.7 / 92.4 |
| H cards | 90.9 | 88.6 |
| D Western | 62.2 | 64.9 |
| New: M2 C / E / F / G / H / I / J / K | — | 61.9 / 70.6 / 95.6 / 74.4 / 96.9 / 99.1 / 96.8 / 91.9 |
| New: X2 C / E / G | — | 71.8 / 85.5 / 78.2 |
| New: S C / G / J / K | — | 70.1 / 87.1 / 96.2 / 93.9 |
| New: L C / G | — | 44.0 / 59.6 (lineage consistency Z below is 100%; the misses are the main syndrome against the reference) |

The customer's 1.1 rows (`judge-qwen-p.mjs`; percentages, n in brackets where a row is not applicable to every case):

| Row | customer 10 × 3 | held-out 32 × 2 | S 137 | L 100 | M2 360 |
|---|---|---|---|---|---|
| T 依据可追溯 (P0 ≥90) | 100 | 98.4 | 94.9 | 96.0 | 97.2 |
| R 随证加减 (P0 ≥90) | 100 | 98.4 | 97.7 | 99.0 | 98.0 |
| Q 治则治法与主证匹配 (P1 ≥90) | 100 | 100 | 100 | 98.0 | 98.3 |
| S 选方 (P1 ≥90) | 100 | 100 | 98.5 | 100 | 98.6 |
| P 配伍 (P1 ≥90) | 100 | 100 | 100 | 100 | 100 |
| K 中成药 (P1 ≥90) | 100 (24) | 96.8 (31) | 97.1 (34) | 100 (48) | 97.7 (128) |
| L 病机 (P2 ≥90) | 100 | 100 | 99.3 | 95.0 | 93.6 |
| Y 出处方义 (P2 ≥90) | 100 | 100 | 99.3 | 100 | 98.9 |
| W 外治 (P2 ≥85) | 100 | 100 (54) | 98.2 (56) | 100 (71) | 98.0 (205) |
| N 调护 (P2 ≥90) | 100 | 100 | 99.3 | 100 | 99.7 |
| V 随访 (P2 ≥90) | 100 | 100 | 90.4 | 97.0 | 93.9 |
| Z 流派 (P2 ≥90) | — | 100 (2) | — | 100 | — |

- **Read the two judges together.** The 1.1 rubric checks the output against itself and the record (is every quoted basis in the record, does 治法 match the system's own syndrome); the module judges compare with dataset answers. Every 1.1 row is ≥90% on every set (lowest: M2 L 病机 93.6, S V 随访 90.4), while M/L C and G sit at 44–75% because the main syndrome differs from the reference (most often a compound reference such as 气虚血瘀 where we write one element, or the reverse).
- **The customer's own 1.1/1.2 numbers that we can compute:** red flags 97.4% (≥95), dose/十八反/special-population audit 100%, disease+syndrome on the customer and held-out cases 100% with no double misses, differentials ≥2 at 98.5%, Western 98.3% on the held-out set (the D exam set is 64.9% against the most specific exam answer).

**Found by the round-10 run, not fixed (per the stop rule).**
- **兼证 from the model's own 「兼」 wording, and duplicated 治法 items.** With pathogenesis written first, the model more often concludes 「病性属痰湿兼气虚」; the self-declared-marker path then adds the 兼证 and appends its method, giving 「燥湿化痰，理气止咳，健脾和胃，健脾益气」. 兼证 rate X 12.4 → 15.2%, H 18.8 → 20.9%, M flat (36.4 → 34.7%); synthetic 10/190 and history 7/52, where the scorer counts any 兼证 as forced. 治法 lists with two items starting with the same two characters: M 15 → 21/360, X 5 → 9/330. The opposite miss also exists: 心血瘀阻证 with six recorded 气虚 findings got no 兼证 (L set).
- **Non-dose pages' follow-up has no day.** 「按医生安排复诊」 on special-population non-dose pages fails the customer's V row 13/136 on S.
- **Model-written defects seen by the reviews:** 病历7 empty 加减 in about one run of three (`trigger_not_current_fact`; the 牙痛 supplement rows have no textbook 加减); 病历2 五味安神颗粒 (心脾两虚 label) for 心虚胆怯; S032 「中度贫血」 at Hb 92 (case C did not fire); S058 「未诉腹痛」 against 「腹中冷痛」; S-lactation-010 disease 鼻塞 with 「无鼻塞」 recorded; a 12–17 y record of 风湿性心肌炎 written as 病毒性.
- **Not a defect:** S131 滑石 先煎 follows ChP 2020 (滑石 先煎, 滑石粉 包煎); the held-out reviewer expected 包煎.
- **Acceptance-set data:** chief complaint taken from occupation or date in M 47/360, X 21, H 29, D 7, A 20 (`round10-sets-report.txt`); M2/X2/S/L are built without it.

**Deploy status (superseded the same day: round 11 freed the host and deployed ea33d20, then dbcca5d).** 604a33b (round 9 + round 10 A/B) was in production. ea33d20 (`deploy/r10-p0`: 604a33b + the P0 fix, without C/ABC) passed `verify:release` and prebuilt, then the deploy script stopped at the host disk floor: 10.1 GB free < 12 GB. Our own reclaimable files on the host (build contexts of 4a6e9cc/bd86afb/324ff55, the bd86afb image) total about 1.5 GB; the rest of the 178 GB belongs to other projects (hecrs-state 20 GB, evimed/rxai images with 29.5 GB reclaimable). The floor was not lowered. Two hours later the host was at 4.4 GB free (98%) from other projects' writes. Production therefore still lacks the pregnancy/lactation/warfarin wording fix.

**Running it again.** `~/runlogs/r1018/scripts/final-run-r20.sh` (generation, resumable; judges detached), then `tally-qwen-sets.py <set>-r20`, `tally-qwen-p.py <P-dir>`, `tally-qwen-cust.py c10|held`, `~/runlogs/fix1012/scripts/score.py <out> --cases <file>`, `work/r1021/p0-audit.mjs <out>…` and `work/r1021/final/dx-halfscore.py <out>`. qwen throughput is about 12 judgements per minute across all processes regardless of worker count, so a full round of judging takes about four hours; give the comparable module sets priority and run the 1.1 rubric afterwards.

### 10/20 round 11: P0 deployed, M02 speedup, cleanup (2026-10-20)

The user chose A (free space and deploy the P0 population fix) and D (M02 latency), then push, deploy, and clean up historical images, caches, process files and temp files. Commits d070936 + dbcca5d; **production runs dbcca5d** (tag `20261020-dbcca5d-prebuilt`), which also puts round 10's C/ABC (7090d85) into production for the first time. `origin/main` and `origin/fix/eval1014-followup` = dbcca5d. Rollback: image `tcm-cdss:20261020-d070936-prebuilt` with `docker-compose.yml.pre-dbcca5d` in the release directory. Notes: `~/runlogs/r1018/work/r1023/`.

**A.** The host had 10.1 GB free (other projects kept writing; it fell to 4.1 GB). Only unused or superseded items were removed; the list is in `~/telemetry-archive/cleanup-20261020.txt` on the host:
- ours: old tcm-cdss images and build contexts, build logs and scripts from June–August, compose backups older than the rollback;
- others': 10/18–10/19 rxai delivery caches whose images were already gone, a tarball next to its extracted directory, two `open-science-*` CI images no container used, and the finished fresh-install test container and volume of the superseded rxai 1c9ba91 delivery (its image and cache kept for their rollback);
- journal vacuum and apt cache.
Volumes, backups, `hecrs-*` state/releases and anything dated today were left alone. After the final deploy the host has 22 GB free. ea33d20 went out first (verify ok, smoke 0 failures); the 8 S-set pregnancy/lactation/warfarin records that had been dosed are now non-dose on production (rechecked again on dbcca5d).

**D: M02 no longer waits for the whole facts extraction.**
- **Where the time went.** Production telemetry: the facts extraction (qwen3.8-max) is decode-bound at about 50 tok/s, so 154–675 output tokens took 3.7–14.2 s. The speculative question chain (question model ~3.3 s + parallel narrow checks ~0.9 s) usually finished first, and M02 then waited for the facts.
- **Streamed facts, early red-flag segment** (`earlyClinicalFactsFromPartial` in `clinical-facts.ts`). The extractor writes disposition → redFlags → affirmedSymptoms → encounterScope (30/30 records). The gate and M02 read only the first two, so the question route compares footprints as soon as the redFlags array closes. The early view is returned only when its conclusion must equal the full one: disposition before redFlags, parse ok, and grounding drops nothing (a drop would trigger the quote-repair round). It goes through the same assembly and signature as the full result and stays in memory; the full result is still parsed, grounded, signed and cached. The extraction is streamed only when a caller asks for early facts (`onEarlyRedFlags`); other routes and the repair phase are unchanged. Measured on 30 records: red-flag segment done at p50 3.4 s / p90 5.2 s against 5.4 / 7.6 s for the whole output.
- **Edge cases left to the full result.** If the JSON breaks after the red-flag segment, or the stream dies and the extraction retries, M02 has already used the early view; every later stage (red-flags, diagnose, prescribe) reads the final facts.
- **The question route no longer binds the extraction to its own abort signal.** red-flags and the no-answer precompute join the same extraction, so M02 returning early must not cancel it (same rule as `stage-prefetch`). Telemetry `m02_facts_overlap` (`factsSource`, `adopted`, `factsWaitMs`). Switch `CDSS_M02_EARLY_FACTS=false`.
- **Routine facts no longer enter M02** (`isM02PromptRedFlagFact`, shared by the prompt's `redFlagSemanticFacts` and `m02ClinicalFactsFootprint`). 12 of 42 speculative questions were discarded offline, 4 of them only because a positive finding graded `routine` was listed (customer cases 3 and 4). The M02 rules already treat routine findings as ordinary symptoms. The screening and priority-evaluation readers are unchanged; negative + urgent still changes the footprint because the screening reader keys on urgency.
- **Measured.**
  - Local paired A/B, same window: held-out 32 M02 p50 6.8 → 4.3 s, p90 12.5 → 10.5 s; customer 10 × 2 p50 5.9 → 4.4 s, p90 9.2 → 7.9 s.
  - Production on dbcca5d, 42 records, one at a time: p50 5.0 s, p90 10.2 s, mean 5.6 s. 36 of 42 used the early segment and adopted the speculative question (average wait 2.8 s).
  - The tail is the 6 records whose facts carry clarify/urgent findings: their red-flag segment is long (~7.4 s) and the question is regenerated with the facts.
  - Two parallel load generators on production made every model call slower (question model 3.3 → 4.1 s, M02 p50 8 s); measure latency one chain at a time.
- **Rejected.** Letting the M02 model skip server-owned fields (schemaVersion, ids, the unknown option) saves about 55 of ~480 output tokens (~0.3 s), and `recordValue` is not always equal to `answer`, so it is not worth a contract change.
- **Tests:** `test:r1023-m02-latency` (14 checks; counter-proofs in `work/r1023/counterproofs.txt`). One old assertion in `test:latency-prefetch-caches` moved possible + routine from "must change the footprint" to "not read".

**Cleanup.**
- **Local:** evaluation outputs, judge results, review packets, gate/deploy/prebuild logs, old output archives, 107 ignored `artifacts/` eval-output directories (the `.md` lists and `artifacts/runtime/` kept), our temp directories in `/tmp`, the npm cache, prebuilt directories after each deploy, and the local `deploy/r10-p0` branch.
- **Kept:** scripts, evaluation sets and cases, review briefs, research and notes, and the dataset archive.
- **Not touched:** other projects on this machine (including their local docker).
- **Measurement secrets** are regenerated from the production container with `~/runlogs/fix1012/scripts/mk-env.mjs` (it reads `/tmp/cdss-measure-secret/prod.env`) and shredded at the end.

### 10/21 round 12: 兼证 by the diagnostics textbook, follow-up when dose is withheld, modifications, anemia grade, denials (2026-10-21)

The user asked for five of the six items left by round 10 (「最后一项先不做，其余的都做完」; the sixth, the patent medicine on customer case 2 whose indication does not match the syndrome, was deferred). Commits 8a1f84e, eaf7e84, 22e2b41, 631bce3; **local, not pushed or deployed** (production still runs dbcca5d). Notes, counter-proofs, the resumable measurement script and probes: `~/runlogs/r1018/work/r1024/` (`TODO.md`, `counterproofs.txt`, `measure.sh`, `ab-secondary.py`, `scan.mjs`, `probe/`). Suite `test:r1024-main` (26 checks).

**1. 兼证 and duplicated 治法.**
- **Criteria table.** `src/data/tcm-diagnostics-syndrome-criteria.json` (121 entries) is cut verbatim, with line numbers, from the local 《中医诊断学》 by `scripts/build-tcm-diagnostics-syndrome-criteria.py`:
  - each entry has 【证候表现】 and 【辨证要点】;
  - the key points are split into specific features and a co-occurrence category (「纳少、腹胀、便溏与气虚症状共见」 → specific features + the 气虚证 entry's manifestations);
  - aliases are only those the book or plain reordering supports (肝火上炎证 = 肝火炽盛证 quotes the book; 津亏肠燥证 = 肠燥津亏证);
  - composites 湿热/痰热/痰湿/寒湿 are built from their two component entries.
  Names with no defensible match (大肠燥热、肝火扰心、风热犯表、脾虚痰湿) stay unknown, and an unknown name is left as it was.
- **One check for every 兼证 source.** It applies to the model's own field, the self-declared-claim path and the round-9 independent-group path (`m03-secondary-syndrome-consistency.server.ts`). A small task only maps verbatim record quotes to the entry's listed items; the server counts.
  - Findings of the main syndrome's textbook row do not count.
  - A normal entry passes with ≥2 specific features (all of them if it lists fewer) plus ≥1 category finding.
  - A composite needs ≥3 findings with ≥1 from each component; an entry without key points needs ≥3 distinct findings.
  - **Same organ as the main syndrome** (心血瘀阻 兼 心阳虚: 心悸 and 胸闷 belong to both rows): a specific feature excluded only because the main row has it still counts when the category has ≥3 findings.
- **On failure:** a model-written 兼证 is withdrawn together with the 治法 items that belong only to it (`therapyItemsOnlyFor`) and its 「兼X」 wording; a path proposal is not added. Switch `CDSS_M03_SECONDARY_CRITERIA`.
- **Same-head 治法 merge.** Two four-character items with the same two-character head become one (健脾和胃 + 健脾益气 → 健脾益气和胃; `mergedSameHeadTherapyPhrases`, exactly two items, purpose tails such as 助运/止痛 go last).
- **Measured.** 60 M2 records (30 with a compound reference, 30 single), criteria on vs off, same day:
  - 兼证 rate 35% → 15%; 治法 with ≥4 items 10 → 6; duplicate heads 0 in both arms.
  - qwen judge: C 32 vs 34/60, E 36/58 vs 34/56, both within noise.
  - Withdrawn in the on arm: 肝肾阴虚 兼 湿热蕴耳, 脾虚夹寒 兼 津亏肠燥, 气血两虚 兼 肾精不足. The on arm's three judge losses are reference mismatches: MTCMB-36's own rationale says 阴津不足 is 兼夹, not a separate syndrome, and the judge wanted the reference's 气虚.
  - Elsewhere: synthetic 190 「无牵强兼证」 184/190 (round 10: 180); customer history 50/52; held-out 32: no 兼证, judge 兼证 100%; customer 10 × 2: no 兼证 candidate in either run.
- **Known limit.** The criteria are the book's key points. 脾肾阳虚 is withdrawn for a record with 浮肿、形寒肢冷、便溏 but no 腰腹冷痛/久泄/五更泻 (RobustSDT-0007, whose reference is 脾肾阳虚 + 水饮凌心).

**2. Follow-up when dose is withheld.** Before, non-dose pages said only 「按医生安排复诊」.
- `doseWithheldFollowupKind` in `diagnosis-safety.ts` uses the same predicates as `derivePrescriptionPermission`, and `followupWhenDoseWithheld` in the delivered surface writes the sentence:
  - red flag: today;
  - pregnancy, lactation, specialist review: within 3 days;
  - anticoagulant: within 3 days, plus a coagulation recheck within 1 week of starting the herbs;
  - child of unknown age: the same day.
- It applies to both stages and the M04 non-dose page.
- Dosed pages: 「请服完本次的药后复诊」 gets the dose count and days from the formula's `followUpAfterDoses/Days`.
- **S set:** 74 of 76 non-dose cases carry a dated node. The other two are limited M03 results whose template says 「完成现场评估或补录后，重新运行辨病辨证分析」.
- **Scorer change.** The 10/13 scorer rejected any 「N天」 in the follow-up. It now accepts 「N天内/N周内」 (【10/21 订正】 in `~/runlogs/fix1012/scripts/score.py`), because the customer's 1.1 随访 row asks for a concrete time.

**3. Modifications (customer case 7 empty in about 1 of 3 runs).** `normalizeModifications` called the model-conditional predicate without the prescription's herbs, so the exemption "every textbook modification herb is already in the formula" (清胃散 with 大黄、石膏、知母) applied only later, after the model's own conditional rows had already been dropped as `trigger_not_current_fact`.
- Case 7 is now non-empty in 4/4 + 2/2 runs.
- Across 351 dosed prescriptions, 6 have empty 加减 (see S044 below).

**4. Anemia grade.**
- The grade follows the record's current Hb (Chinese adult scale: >90 g/L 轻度, 61–90 中度, 31–60 重度, ≤30 极重度; `recordAnemiaGrade`).
- It is not applied in pregnancy, under 6 months, with readings in different grades, with any reading ≥130, to history readings, or to unit-less small values.
- The first cut regraded only names. Held-out S032 then showed 「轻度贫血」 next to 「中度贫血」 in `coding.display`, the Western rationale, a differential's points, key evidence and `redFlagLoop` (judge hard error).
- Now every string in the delivered payload is regraded (`regradeAnemiaEverywhere`), except hypothetical wording (若进展为重度贫血) and strings quoted verbatim from the record. Names are regraded even when the record itself says 中度.
- Replay over 551 saved outputs: 22 have a gradable Hb, 8 strings change, all of them S032.

**5. Denials of recorded findings** (held-out S058: record 「腹中冷痛」, output 「未诉腹痛」).
- **The rule.** `withoutDenialsOfRecordedFindings` drops a 「未诉/否认/未见/没有/无 + X」 item when the record affirms X and does not also deny it. It runs after `unrecordedNegativesAsNotReported` on rationales and differentials. A clause emptied this way takes a dangling 「与X相区分」 with it.
- **Split two-character terms.** A body-site character and a symptom character with one or two modifiers between them count as X (腹中冷痛, 腰酸痛, 胁肋疼痛). Both are closed sets, and the guards are: no negator or conjunction in the gap, no negation earlier in the clause, not followed by 不明显.
- **Narrower terms (fixed the same day).** The group expansion used in the affirming direction must not let a broader record word prove a narrower denied word. The first commit deleted a correct 「未诉咳痰」 against 「咳嗽不重」, and would have let 「下腹痛」 prove 「上腹痛」 (replay: 60 of 442 records for 胃脘痛 alone).
  - When X is in `NARROWER_THAN_GROUP_CANONICAL`, the record must contain X itself.
  - This is the same table the negation direction uses. With it, no deletion is added anywhere.
- **Left.** A model-written denial of a recorded finding in different wording still passes, for example 「无流清水样涕」 against 「流清水样鼻涕」 (synthetic S001). `unrecordedNegativesAsNotReported` then turns it into 「未诉…」.

**Measured on the final code** (local route harness, customer request shape; qwen3.8-max judge with the same scripts as round 10; round-10 numbers in brackets).

| Set | Result |
|---|---|
| Customer 10 × 2, qwen, failures per column | r1: 中医诊断 1 (病历10 辨病依据), 中医鉴别 1 (病历9: 风热疮 listed for 瘾疹 with 「均见风团样皮疹」); r2: 0. No red flag on 1/2/7/9; disease, syndrome, formula identical across runs |
| Held-out 32, qwen | every block ≥ 96.6% except 红旗与剂量档 93.8% (S160/S162: the judge read the interface value `limited_dose` as a contradiction); 加减 96.6% (S044) |
| Customer history 52 (`score.py`) | 证候 92.3 (80.8), 注意事项 92.5 (87.5), 复诊计划 100 after the scorer correction, other blocks 97.5–100 |
| Synthetic 190 (`score.py`) | 证候 92.1 (90.0), 注意事项 88.0 (84.3), 复诊计划 100, 红旗与剂量边界 98.9 (S128 is the round-8 borderline case; S012 see below), other blocks ≥ 95.6 |
| S set 137, customer 1.1 rubric (qwen) | V 随访 98.5 (90.4): the two misses are S-renal-008 (limited M03, below) and a lactation case whose 3-day node the judge found too thin. T 依据可追溯 93.4 (94.9), all other rows 96.9–100 |
| Stage medians (synthetic 190) | question 4.4 s, diagnose 11.0 s, prescribe 11.1 s |

**Found by this round's runs, not fixed (stop rule).**
- **S-renal-008 gets a limited M03 in 4 of 5 runs.** The record is one long sentence that ends 「…腰痛乏力，肾功能不全既往规律口服金水宝（外院）」. The model quotes the whole sentence as every 主证依据 and 病机链 fact, and `isCurrentPositiveTcmAnchor` reads the 「既往」 near its end as making the whole sentence historical, giving `tcm_syndrome_current_fact_missing`. This is the class round 7 fixed for sentences that open with 既往. It is unrelated to the 兼证 criteria (it reproduces with each switch off). Changing that shared predicate needs a two-way corpus replay.
- **S044 loses its 加减 after review.** `modificationReview.retainedCount` is 2–3 but `modifications` is empty. Instrumented runs show the rows are already gone before the route's final transform, i.e. inside the stream layer's `finalizeM04CandidateContent` (one of `dropUnsupportedM04ModificationDirections`, `declassifyAndDropOpposingM04CandidateHerbs`, `enforceM04PriorStageOwnership`). The rows are 「若壮热口渴，便秘尿赤」 + 黄芩/黄连 on a cold-damp 藿香正气散 case. The exact step was not pinned.
- **Customer case 9 (one run):** the differential top-up listed 风热疮 for 瘾疹 with 「均见风团样皮疹」.
- **8 of 555 red-flags calls returned `semantic_screen_unavailable`.** The facts extraction was aborted at its 10/15 s deadlines while the qwen judges ran on the same Bailian account. These cases fail closed (non-dose at the red-flags call; later stages re-read facts). Do not run qwen judging concurrently with generation if the red-flags numbers matter.
- **Pregnancy disease rationale contradicts itself** in 3 of 20 S-set pregnancy records (「属胎漏…故不归胎漏」 when 腰酸腹痛 point to 胎动不安); model-written, the T-row misses.
- **Precaution count:** more than 5 lines in 7 of 158 synthetic and 2 of 40 history prescriptions.

**Running it again.**
- Generation: `bash ~/runlogs/r1018/work/r1024/measure.sh` (resumable).
- Judges: `judge-qwen.mjs M2 4 <keys>` with `OUT_SUFFIX` and `JUDGE_MODULES=C,E`; `judge-qwen-cust.mjs c10|held <out> <judgeDir>`; `judge-qwen-p.mjs <out> <judgeDir>`.
- Checks: `node work/r1024/scan.mjs <dirs>` (deterministic, `VERBOSE=1` lists hits; most denial hits describe the other disease), `python3 work/r1024/ab-secondary.py`, and `score.py <out> --cases <file>`.

### 10/21 round 13: the page shows ABC fields + evaluated items only; same record → same result; model pairing (2026-10-21)

The user asked for three things:
- a cleaner page: show what ABC returns, and drop anything the evaluation does not score. The backend interface is untouched, because the customer is integrated;
- the same input should give the same result twice;
- a decision on whether every model should be deepseek-flash.

Commit e64f1da, local, on top of the undeployed round 12. Notes, measurement scripts and screenshots: `~/runlogs/r1018/work/r1025/`. Suite `test:r1025-main` (11 checks, counter-proofs in `counterproofs.txt`).

**Page doctrine (`src/lib/clinician-page-view.ts` holds the list; only `DiagnosisClient.tsx` changed).**
- **Kept:** the union of ABC's six blocks (+ 外治) and every item the acceptance standard (1.1/1.2) and the 10.12 eight columns score:
  - red flags; disease and syndrome with their basis; Western name + 推理说明; TCM differentials;
  - 治则 + 总治法; 病位/病性/总体病机;
  - formula with one 出处 line; herb table 药名/剂量/角色/功效; 煎服法; 加减 one line each; patent/Western medicines; treatment cards;
  - 饮食/生活/情志; 注意事项; follow-up; lineage (when chosen); the follow-up question.
- **Western stays** because 1.1 scores 「西医诊断准确率 ≥90% P0：诊断方向及依据」.
- **Hidden:**
  - citation links, the ICD chip, Western differentials and evidence groups;
  - symptom clusters, chain cards, uncertainties, sub-therapies, classic text, formula provenance detail;
  - inventory chips (a 9/28 customer requirement; HIS `herbAvailability` still carries them);
  - 运动/穴位/节气调护, the prescription safety summary, the status table, 需优先补充, 风险复评;
  - 辨证充分度, quality annotations, the case-level badge.
- **Follow-up** shows the M05 「随访管理方案/转诊评估/红旗预警」 items (`followupPlanItems`; its 注意事项 duplicates the care section and is skipped), falling back to `followupSafetyNet`.
- **Signed payload, API output, HIS scheme and the download report are byte-for-byte unchanged.** Eleven suites had page-side assertions moved to the new doctrine; their server/HIS halves are unchanged. Dead helpers that only fed hidden blocks were deleted from `result-display-policy.ts` (the orphan guard in `test:suggested-check-tiering` demanded it).
- **Size:** customer case 4 rendered as text went from 190 lines to 79.
- **Layout:** the xl report panel is only 410–460 px wide although breakpoints are viewport-based, so herb table, decoction, medicine and treatment grids are single-column at xl.

**Same record, same result.**
- **Measurement:** 42 records (customer 10 + held-out 32), two independent processes, reuse off, prompt-hash preload. Fields identical between the two runs:

  | Field | Identical |
  |---|---|
  | red flag, disease | 42/42 |
  | syndrome | 41/42 |
  | formula | 40/42 |
  | Western | 33/42 |
  | 治法 | 35/42 |
  | herbs | 29/42 |
  | doses | 9/42 |
  | 加减 | 17/42 |
  | follow-up question | 22/42 |
  | precautions | 4/42 |

  In 41 of 42 the first differing request was a *prompt* that differed, and it differed because an earlier model output differed (mostly facts `affirmedSymptoms`, then the M02 question). Only one case had identical prompts and a different output. **Temperature 0 does not make DeepSeek or Qwen deterministic; the only guarantee is compute once and replay** (stage-result reuse, production only).
- **What was wrong with reuse:**
  - The page sends `hisRecord.caseId/updatedAt`, `faceCapture.*At` and similar, so its fingerprint changed on every click; **page users never got a reused result**. The fingerprint now drops `SESSION_METADATA_CONTAINERS` × (`caseId|encounterId|*At`). The customer's request shape was not affected.
  - M02 was outside reuse. The question route now goes through `coalesceStageResponse` (stage `question`; downstream outputs excluded from its fingerprint). Server fallback questions are not cached.
  - M05 authoring now runs at temperature 0. M05 is not in reuse: its inputs are signed, and rebinding a replayed signature is the 10/12 409 class.

**Model pairing (decided: not all deepseek-flash).**

Production used Qwen in only three places: facts extraction (`qwen3.8-max`, p50 6.5 s / p90 11.1 s), the medicine planner (`qwen3.8-flash`, 2.1 / 3.4 s), and repair / strict fallback (~0.2% of calls). Every other call already ran on deepseek-flash. Both facts extraction and the planner now resolve endpoint and key by model family (`textModelConfigForModel`), so either can be switched by env alone.

| Task | Decision | Measured |
|---|---|---|
| Facts extraction | stays `qwen3.8-max` | A red-flag set: max 324/340 = 95.3% vs flash 316/340 = 92.9% (below the 95% P0 line; 9 unavailable). Facts class parity (RUNS=3): 17 failures each, but flash judged current events historical (holdout2 18/24) and was unavailable 11 times vs 1. Same verdict as 9/11 and 9/19 |
| Medicine planner | **`deepseek-flash`** (`MEDICINE_PLANNER_MODEL`, new; compose default set) | per call 2.1 → 0.9 s; M04 p50 10.3 → 9.6 s, p90 13.0–14.1 → 12.0 s; qwen 1.1 rubric 中成药 100% in both arms; fewer cases get a recommendation (19 vs 25 of 42) |
| Strict fallback, M03 repair | stay Qwen | ~0.2% of calls; the only cross-provider redundancy when DeepSeek fails (402 incident) |

1.1 rubric on the planner arm: every row ≥97.6%. The T and R misses were in diagnosis and modifications, not the planner. Other stage medians were unchanged: question 4.2 s, red-flags 1.7 s, diagnose 10.4 s.

**Also fixed:** `regress-facts-class-parity` crashed on `mode: "sanitizer"` fixtures (no contexts); it now skips them.

**Found, not fixed (stop rule).**
- From round 12: S-renal-008 limited M03, S044 加减 lost in finalize, customer case 9 风热疮 differential.
- A 12-year-old got a pregnancy/lactation line in precautions.
- A red-flag page with a facts finding graded `urgent` on a vital sign still depends on the facts model's grading.
- Production needs `MEDICINE_PLANNER_MODEL=deepseek-flash` in the release override; compose's default does not override an explicit runtime env.

### 10/22 round 14: the items left by rounds 12–13, and rounds 12–14 in production (2026-10-22)

The user asked for every found-but-unfixed item to be researched or thought through, fixed where possible, then committed and deployed. Commit 14cb304. Notes, replay and counter-proof scripts: `~/runlogs/r1018/work/r1026/`. Suite `test:r1026-main` (20 checks, each with a counter-proof in `counterproofs.txt`).

**Fixed.**
- **A late 「既往/曾经」 made the whole sentence historical** (`isCurrentPositiveTcmAnchor`).
  - S-renal-008's record ends 「…腰痛乏力，肾功能不全既往规律口服金水宝」. The model quotes the whole sentence, so 4 of 5 M03 runs became the limited result.
  - A forward anchor now governs only its own clause and the clauses after it. Outcome words (已缓解/已治愈/目前稳定…) still make the whole sentence historical, and a sentence that starts with 既往 is unchanged.
  - Replay over 65,854 anchors and record sentences: 6 changed, all prefix symptoms becoming current. S-renal-008 completes in 3 of 3 runs.
- **The finalize direction filter deleted textbook modifications.**
  - `dropUnsupportedM04ModificationDirections` lacked the textbook exemption that the compiler and the final contract already apply. It now calls the same exported `isTextbookConditionalModification`.
  - S044 (外邪犯胃证) loses 「若见壮热口渴，便秘尿赤…加黄芩、黄连」 no more: 3 of 3 runs keep it.
- **Differential 「reason」 claimed shared findings the other disease does not have** (风热疮「均见风团」).
  - Both the authoring task and the M03 rule now say the reason may only name what the other disease itself has and the record shows.
  - The authoring JSON writes `typicalManifestation` before `reason`, since field order is reasoning order with thinking off.
- **Pregnancy/lactation advice for 12–14-year-old girls.** `pregnancyAdviceRelevant` sits on top of `reproductiveAdviceRelevant`:
  - from 15 (the demographic reproductive age 15–49), or younger when the record mentions 停经/月经推迟/性生活/妊娠/早孕/哺乳/HCG;
  - it gates precautions, per-herb cautions (`HerbBoundaryAudience.pregnancy`), follow-up signs and the acupuncture card's 「如有怀孕可能请先告知医生」;
  - menstrual advice stays at 12, and the gate's pregnancy screen (`pregnancyScreenRequired`, 10–59) is unchanged;
  - 「儿科 0–14 岁」 was considered and not used: no national rule text was found.
- **Precautions.**
  - A toxic herb counts as covered by identity (`formulaAnalysisHerbMentions` + `canonicalTcmHerbIdentity`), so 「附片有毒」 covers 附子. The rule line was added twice before.
  - Above 5 lines, the generic 「如正在服用其他药物请告知医生」 and second-and-later pregnancy lines go first (`withinPrecautionCap`). Anything else stays even if the count is still over 5.
  - det42: every prescription now has 3–5 lines.
- **Combined textbook sections (胎漏、胎动不安; 堕胎、小产).**
  - The generator took 「病名虽不同，但临床难以截然分开」 as the definition, so the model never saw what separates the two names. It wrote the first one verbatim and then argued 「故不归胎漏」 (3 of 20 S-set pregnancy records).
  - The generator now cuts each name's own defining sentence (diff: exactly these two definitions).
  - The candidate block shows both sentences, and the prompt says to write the name that fits.
  - Anchoring (`withDeterministicFormulaReferences`) no longer renames a model-written half back to the section name.
  - Result: 腰酸/腹痛/下坠 cases 12/12 胎动不安; bleeding-only cases 5/6 胎漏.

**Looked at, not changed.**
- **「Vital urgency depends on the facts model」 (round 13) is a measurement artifact; the harness was fixed, the product was not changed.**
  - The `outpatient_record` parity context carried a structured T 36.5℃ that contradicted the sentence's 35.x℃, so 「possible/clarify」 was a sensible judgement. 14 of round 13's 17 parity failures were this.
  - `scripts/lib/open-language-class-contexts.mjs` now sets the structured temperature to the sentence's own reading when it states exactly one, and omits it when it states several. That is the golden baseline case's shape.
  - Only temperature changed. Deleting the structured BP was tried first: it added 「high_risk_missing_vitals」 to the deterministic BP fixtures, which were built on the complete template.
  - Gate replay over all 753 fixture sentences in that context (status, dose, red flags, advisories, missing items): 0 changed.
  - Re-measured with qwen3.8-max, RUNS=3: that class 2/12 → 12/12 (development) and 2/6 → 6/6 (held-out). All parity failures went 17 → 6; the 6 are disposition-time-window sampling in the sparse context, which the template change does not touch (3 in round 13).
  - Pinned by `test:r1026-main` 7.1.
- **A model-written normal claim against an abnormal record** (S162 「本例精神尚可」 vs 「精神疲倦」): 1 in 687 saved diagnoses. The claim-check prompt already covers contradictions, so no rule was added.
- **病历2 五味安神颗粒** is still deferred by the user.

**Measured** (local, customer request shape):

| Set | Result |
|---|---|
| det42 (customer 10 + held-out 32) vs round 13 | disease 42/42 identical, syndrome 41/42, formula name 39/42 (加减 suffix or known borderline cases) |
| qwen 1.1 rubric, det42 | every row ≥ 96% (R 97.6: S058 一条加减; K 96.0: 病历2) |
| Affected cases × 3 | listed above |

**In production (14cb304, deployed 2026-10-22 about 10:25 Beijing; tag `20261022-14cb304-prebuilt`, same release directory and `20260927-dsrepair` override).** This deploy carries rounds 12, 13 and 14 (production had dbcca5d).
- **Override:** it now sets `MEDICINE_PLANNER_MODEL: deepseek-flash`; backup `production.override.yml.pre-planner-20261022`.
- **Verification:** `verify:deployed-image` passed (commit, digest, strictReady, both model families). `regress:prod-smoke` had 0 failures (cold M03 P95 15.4 s, M04 P95 11.2 s).
- **Live probes on hospital-b** (regenerated): S-renal-008 complete, S044 keeps the textbook 加减, 病历9 differential reasons correct, the 12-year-old has no pregnancy lines, S-pregnancy-004 → 胎动不安.
- **Rollback:** image `tcm-cdss:20261020-dbcca5d-prebuilt` with `docker-compose.yml.pre-14cb304`, plus the override backup.
- **Disk.** The host had 11 GB, below the 12 GB floor. The floor was reached with our own files only: the d070936 image (rollback of the rollback), the dbcca5d build context (its image stays), journal vacuum and apt clean, logged in `~/telemetry-archive/cleanup-20261020.txt`. 15 GB free after the deploy. Locally the 2.3 GB `.next` dev cache in the main checkout had to go before the prebuild.
- **Helper fixed in passing:** `~/runlogs/fix1012/scripts/with-prod-env.mjs` defaults its cwd to a deleted worktree; pass `WITH_ENV_CWD=$PWD`.

### 10/22 round 15: the external review — element support, evidence labels by source (2026-10-22)

**Where it came from.** The user forwarded an external review of production 14cb304 (with its test script). The reviewer worked from interface doc V2.27 and hospital-a. We re-ran the script on hospital-b; material, the reproduction and the analysis are in `~/runlogs/r1018/work/r1027/` (`ANALYSIS.md`, `repro/`, `scan-elements.py`, `probe/`).
- **What the review got right.** On the palpitation case the main syndrome 心虚胆怯证 equals the customer's own standard answer for 病历2. The problem is a second chain node with no grouped evidence: the reviewer got 「心血不足 → 养血安神」 plus 酸枣仁, and our re-run got 「肝血不足 → 养血柔肝」 plus 白芍.
- **What it misread.**
  - The Western `supportingFacts` / `limitations` / `suggestedChecks` are empty on purpose since V2.35 (the customer's red box). The basis is in `clinicalRationale`, `candidates[]` and `differentials[]`, but §5.1 of our own doc still pointed at `supportingFacts`.
  - The page needs only sex and chief complaint.
  - Parallel identical requests join one computation, so they say nothing about stability.
- **Research.** Notes are in `ANALYSIS.md` and the two agent reports summarised in the round notes.
  - There is no public "血虚 needs ≥N findings" threshold. The usable rule is the 《中医诊断学》 key-point co-occurrence, which round 12 already cut into `tcm-diagnostics-syndrome-criteria.json`.
  - Models almost never label "insufficient evidence" themselves: ConfiDx found a best untrained recognition rate of 0.057. The criterion therefore has to live outside the model.
  - 酸枣仁 is textbook for 不寐·心胆气虚 (安神定志丸合酸枣仁汤). The defect is the pathogenesis claim, not the herb.
  - FDA's 2026 CDS guidance asks for the key variables and explicitly warns against overload. It does not ask for every input, so the empty arrays can stay.

**What changed.** Suite `test:r1027-main` (18 checks, each with a counter-proof in `counterproofs.txt`).
- **Element support (`m03-element-support.server.ts`, data `tcm-deficiency-element-lexicon.source.json`).**
  - It finds deficiency elements (气虚/血虚/阴虚/阳虚, with the organ just before them) in chain nodes and the nature axis that the primary or secondary syndrome name does not entail.
  - The entailment rule is deliberately loose, only meant to catch clear extras:
    - a name with 虚/怯/弱/亏/不足/衰/不固 covers 气虚 of its organs (肾: every type);
    - 两虚/不足证/亏虚证 cover all types of the organs named;
    - 虚寒 → 阳虚, 虚火/虚热 → 阴虚;
    - 肝阳/阳亢/风阳/相火/心肾不交 imply 阴虚; 下元, 劳淋 and 失健运 are listed too;
    - 脾 and 胃 are one group, and 阳虚 covers 气虚 of the same organ.
  - Each extra element runs through the **same** criteria check as 兼证 (`verifySecondaryByCriteria`; the main row's own manifestations do not count).
    - Only the organs the name does not cover are checked: 「脾肾气虚」 under 肾气虚证 is checked as 脾气虚证.
    - The single-organ entry is used if it exists (肝血虚证), otherwise the type entry.
    - When the name has no element of that type at all and the organ entry fails, the type entry is checked in parallel (`combinedElementVerdict`). If it passes, the element stays with confidence 低: the element holds, the organ is the inference. Example: 湿热壅盛证 with 「肾阳不足」 and grouped cold signs but no 腰膝冷痛.
    - At most 2 types per case, in parallel with the 兼证 and claim checks, so it adds no serial wait. It triggers on about 17% of outputs (87 of 513 saved).
  - **Fail:**
    - the clause naming the element and the therapy items only for it (养血/补血…, never the textbook 治法's own items) are removed from the chain;
    - a node left with only dependent clauses (兼…) or no therapy is dropped, but never one holding 无汗/自汗, and never the last node. The first node can go too: an excess primary whose chain opened with 「脾肾阳虚气化失司…」 (S-renal-009, no commas to split on) kept the deficiency claim until that rule;
    - the element is removed from the nature axis, the rationale and the overall pathogenesis;
    - an uncertainty named after the checked entry is added (「是否兼肝血虚：肝血虚的辨证要点（眩晕、视力减退、肢体麻木与血虚症状共见）在本例尚未成组出现」). It is not named after the type: 「是否兼气虚」 under 肾气虚证 contradicted the primary;
    - M04 never sees it.
  - **Pass:** the node's evidence becomes `kb_entry` 「《中医诊断学》X证辨证要点」, with confidence 中, or 低 on the type-entry fallback.
  - **Unknown** (task failed or no entry): nothing changes.
  - Switch: `CDSS_M03_ELEMENT_SUPPORT=false`.
- **Our own validator erased our own provenance.** The compiler wrote textbook 加减 sources as `model_inference` + 「《…》」. `sanitizeEvidenceObject` therefore downgraded them to `insufficient` 「内部证据缺口」, and the delivered surface then blanked the source. That was 499 of 567 saved modifications, against V2.35's promise.
  - `governed-evidence-sources.server.ts` verifies textbook row, textbook 加减 raw and 《中医诊断学》 key-point sources verbatim against the local tables (`textbookProvenanceVerified`).
  - `EvidenceScope.governed` accepts them for `kb_entry` only.
  - The routes pass the verifier in, because the 5MB table must stay out of `cdss-evidence-context` (it reaches the browser bundle through `diagnosis-types`).
  - Textbook modifications are `kb_entry`; patient-quote triggers are `model_inference`/中; model conditionals are `model_inference`/低.
- **Evidence labels by source (delivered surface).** Before, chain, subTherapies and herbs were 100% the constant 「病例内推理/中」. Now:
  - the first chain node on a textbook row is `kb_entry` 「《中医内科学》心悸·心虚胆怯证」;
  - subTherapies mirror their node;
  - herbs in the named formula's composition (catalog or textbook row, by composition identity) take the formula source;
  - added herbs keep `model_inference`.
- **Wording.**
  - The resolutionReason system sentences 「可逐字回溯…」「按有界建议展示」「标记为已解决」 become clinical wording in the delivered surface's closed set. The source strings are untouched, because `applyM03AdvisoryQualityBoundaries` reads 「有界」.
  - The two server uncertainty items 「辨证推理质量边界 / 西医诊断依据边界」 are not delivered.
- **Decoction line.** Herbs whose requirement says 捣碎/打碎 are named after the timing groups (「酸枣仁用前捣碎」).
- **Western rationale follows the name.** After the name check downgrades (74 renamed outputs, 28 still said 「符合缺铁性贫血」 under 「贫血」), assertive frames become 「考虑X可能」 (D) or 「需与X鉴别」 (A–C) (`rationaleAlignedWithRenamedPrimary`). A primary reselection prepends its reason (replace) or appends it (append).
- **Found while measuring, fixed in the same round.**
  - `enrichPrescriptionProvenance` rewrote **every** 先煎 on a line that mentioned 酸枣仁 to 捣碎后同煎. Once the usage line named 酸枣仁, 龙齿 became 「龙齿捣碎后同煎20–30分钟」. The delivered surface's BEST4SDT-139 patch for 「龙齿捣碎后同煎」 in precautions was the same root cause. Only the 先煎 right after 酸枣仁 is rewritten now.
  - Therapy items with the organ inside (「养肝血」「滋肾阴」) count as therapy for the element.

**Measured (local route harness, customer request shape, same day; the raw outputs were deleted in the evening cleanup, the numbers are recorded here; the case set is `work/r1027/target-elements.json` and the summary script `work/r1027/probe/summarize.mjs`).**

| | element check off | element check on |
|---|---|---|
| Targeted 22 records × 2 (saved outputs that triggered): outputs still carrying an unchecked or failed extra deficiency element | 38/44 | 13/44 (the rest were checked and passed, or are nature-axis items that cannot be emptied) |
| Same: elements withdrawn into an uncertainty / checked and labelled | 0 / 0 | 29 / 4 outputs |
| M03 complete; diagnose median; prescribe median | 44/44; 13.3 s; 9.7 s | 44/44; 13.6 s; 9.7 s |

- **det42 (customer 10 + held-out 32) against this morning's round-14 run (det-r26).**
  - Disease is identical in 42/42, syndrome in 41/42. On the customer 10, disease and syndrome are 10/10 and formula 9/10 (病历9 消风散 → 消风散加减).
  - The element check withdrew in 3 of 42: 病历2 (脾气虚, 心血虚), 病历3 (脾气虚), S054 (脾阳虚). The customer's standard answers for 病历2/3 have no 兼证.
- **Evidence labels on det42, round 14 → 15.**
  - First chain node `kb_entry`: 0 → 40/42.
  - Herbs `kb_entry`: 0 → 221/369.
  - Modifications `kb_entry`: 0 → 81/99; `insufficient` 83 → 1.
- **Latency on det42.** Medians: diagnose 10.3 → 10.4 s, prescribe 10.4 → 9.6 s.
- **External-review palpitation case on final code, × 2:** 心虚胆怯证 / 虚则补之 / 镇惊定志，养心安神 / 安神定志丸加减. 肝血不足 is gone from the chain and the 养血 items with it; the uncertainty reads 「是否兼肝血虚」; the usage line has 龙齿先煎 and 酸枣仁用前捣碎. 酸枣仁 can still be chosen as a 安神 herb, which is textbook for 不寐·心胆气虚.

- **Interface doc V2.38.**
  - §5.1 now points to where the Western basis is.
  - New §3.12 「测试与验收怎么做」 covers version check, joined/reused vs regenerate, evidence label meanings, rate limits, and the tongue/pulse page.
  - The changelog sums up 10/14–10/22.
  - §3.9 now says M02 is reused too.
  - `test:api-doc-field-parity` registers `westernDiagnosis.candidates[].keyEvidence` as conditional.

**qwen 1.1 rubric (same scripts as rounds 10–14).** Every row is ≥95% in every arm, so the rubric is saturated and cannot show this round's effect.
- det42: round 14 → 15 is unchanged within noise (R 41 → 40 of 42; every other row 100%).
- Targeted ON vs OFF: ON has 2 L (病机分析) failures.
  - S189.r2: the two arms generated different primary syndromes (脾虚证 vs 实热证). This is generation variance, and the element check withdrew nothing there.
  - S-pregnancy-014.r1 (胎漏·血热证): the check withdrew 气虚, because the record matches only 乏力 among the 气虚证 key points (脉细滑数 is not 脉虚). The judge wanted the deficiency kept. This is a real disagreement between the criteria and the judge, so it is recorded here rather than tuned away.

**In production (ccb67f4, deployed 2026-10-22 about 20:35 Beijing; tag `20261022-ccb67f4-prebuilt`, same release directory and `20260927-dsrepair` override).**
- **Verification.** `verify:release` was green (275 suites). `verify:deployed-image` passed (commit, digest, strictReady, both families). `regress:prod-smoke` had 0 failures (M03 P95 14.7 s, M04 P95 11.5 s).
- **The external reviewer's script, re-run on hospital-b.**
  - Red flags 10/10; no tongue/pulse gives a bounded result; early menses keeps 月经 in its basis.
  - Palpitation: 心虚胆怯证, the second node 「神不守舍而寐浅多梦 → 养心安神，和血宁心」, the uncertainty 「是否兼心血虚」, textbook 加减 as `kb_entry` with the textbook raw, and a correct usage line.
  - The stomach case now picks the disease 胃痞 (肝郁气滞证, 越鞠丸合枳术丸) instead of this morning's 胃痛·肝气犯胃证. The element check did not fire and labels do not affect generation, so this is the disease pick varying on a new build (the reuse fingerprint includes the build digest). 「胀痛」 reads more like 胃痛. Left for a later round.
- **Rollback.** Image `tcm-cdss:20261022-14cb304-prebuilt` with `docker-compose.yml.pre-ccb67f4`.
- **Disk.**
  - The host was at 1.8 GB before the deploy, because other projects (rxai upgrade dumps, hecrs) keep writing.
  - With the user's approval, the Docker build cache (3.4 GB reclaimed), our dbcca5d image and the 14cb304 build context were removed; the list is in `~/telemetry-archive/cleanup-20261022.txt` on the host. The four dangling images are referenced by rxai/hecrs containers and stayed.
  - The user approved a 9 GB floor for this deploy only (the script default stays 12). By the time the script checked, the host had 14 GB, so the floor was not actually lowered. It was back at 3.1 GB minutes later.
  - **Evening cleanup on the host.** The user also asked to clear other projects' temp files, historical images and process files. The host ended at 4.4 GB. What was removed:
    - superseded unused CI/runtime images. One recent rollback was kept per product: open-science 02db5f94f26e, rxai de995e8, ours 14cb304;
    - the finished rxai fresh-install test container from 10/20;
    - the build cache;
    - unlinked anonymous volumes and our three old deployment volumes.
  - **Images also referenced by digest from the local registry `127.0.0.1:35541/evimed-selected` only lose their tag on `docker rmi <tag>`** and free nothing. Remove them by ID with `-f`, or leave them. The 「unique size」 in `docker system df -v` overstates what removal frees, because most layers are shared with the running images.
  - Backups, database dumps (rxai pre-upgrade dumps in `~/.cache`) and project data directories (hecrs-state/backups/incoming/releases…) were left alone.
  - Locally, the approved cleanup was superseded outputs, `node_modules/.cache`, `~/.npm` and `~/.cache/uv`. The local prebuild left 298 MB free on /home; the artifact was deleted after the deploy.
  - **Evening cleanup on this machine.**
    - What was removed: every `/tmp` entry owned by coder with no change in 24 h and no process using it (5,706 entries; / went from 2.1 → 9.2 GB free), the jiti and node compile caches, and the pnpm/corepack caches.
    - Kept, because they are in use: `/tmp/bat-pg` (a running postgres whose binaries are in `~/.cache/evimed-pg`) and `/tmp/code-server`.
    - `/tmp/rxai-codex` was a linked worktree of `~/workspace/合理用药`. It was clean and its HEAD was on origin, so it was removed with `git worktree remove`.
    - The deleted names are in `~/runlogs/r1018/work/r1027/local-cleanup-20261022.txt`.

### 10/24 round 16: the customer's 100-case test set and "pregnancy status unknown read as possible" (2026-10-24)

The user sent the customer's 100-case test set (two versions; the updated one sets 诊疗思路 and 饮片味数 per case) and a page screenshot: a 36-year-old with insomnia whose 问诊补充 said 「末次月经及妊娠可能性尚待核实」 got 「已记录妊娠、哺乳或备孕阳性/可疑状态」, no dose, 「妊娠相关腹痛、出血或循环症状需优先排除产科急症」 and 「3天内到产科」. Material: `~/runlogs/r1018/work/r1028/` (`cases-v2.json` page-shape cases from `scripts/convert.py`, `scripts/page-chain.mjs` page-shape driver, `expect.py`, `scripts/score.py`, `scripts/judge.mjs` + `panel_page.py` + `tally.py`, `replay/`, `counterproofs.txt`). Suite `test:r1028-main` (28 checks, every one with a counter-proof).

**Test the page shape.** The screenshot came from our own page (request archive 10/23 02:33): `hisRecord.fields` (zhushu/xianbingshi/…/tcmDetail = 问诊补充/fuzhuJiancha/tcmLineagePreference), `conversation` = one user message with the whole raw text, `questionOutcome` not_needed / skipped. `page-chain.mjs` reproduces it (red-flags → question → skip or proceed → red-flags → diagnose → prescribe → assess); `REPO=` points it at a worktree.

**What was wrong, by class (each pinned in `test:r1028-main`, shared predicates replayed old vs new on 20,597 records and every change read; notes in `replay/NOTES.md`).**
- **Pregnancy status.** `assessPregnancyState` read 「妊娠可能」 as possible even when followed by 尚待核实/尚未排除/不详 — now unknown (`PREGNANCY_STATUS_PENDING_TAIL`); 「不能排除妊娠」 and cue-backed forms stay possible. Postposed denial (「妊娠状态明确否认」「怀孕已排除」) is negative. Current pregnancy written as 妊娠N天, 妊娠腹痛/恶阻…, 胎漏, 胎动不安, 先兆流产, 单胎/宫内妊娠, 「妊娠后已经…」 is positive (37 corpus records of pregnant women had been dosable). Negations no longer cross commas; similes (「如孕5月」) and birth history (「孕32周出生」「孕36+2周早产」) are not pregnancy — the latter gave a 3-year-old girl (C077) a pregnancy hard boundary and 「3天内到产科」. For children under 10, clauses about the mother (母孕期…, 出生体重) are dropped from the maternal-state text.
- **Obstetric advisory** reads the pregnancy assessor (positive/possible) or 「育龄女性停经/月经逾期 + 阴道出血或腹痛」 instead of the bare word 妊娠 (which fired on 「妊娠可能性尚待核实」 + 头晕, on infertility records and on 「妊娠期高血压病史」). Abdominal pain is matched as 腹 + ≤2 chars + 痛 (「下腹隐痛」), without negation in the gap. A ≤42-day postpartum path was tried and withdrawn: it flagged ordinary postpartum colds.
- **M04 special-population contract** (`M04_SPECIAL_POPULATION_MATCHERS` pregnancy arm) and the fallback reference page now read the assessor too: 「近期未计划妊娠」 (C039) had made 半夏/天南星 pregnancy T1 and the page non-dose.
- **Pregnancy advice** (`pregnancyAdviceRelevant`) is off when pregnancy is explicitly negative and conception is not positive (C018).
- **Weight loss** with a number but no 「不明原因/进行性」 is an upper-GI alarm only with a current digestive symptom (governed list + new `weightLossDigestiveContext` in T6, clause-level polarity); C031 (diabetes) lost the false red flag.
- **「无尿痛/无尿频/无尿意」** no longer trigger the shock advisory (57 corpus records); a negated sibling 「无…持续呕吐」 no longer makes bloating a priority evaluation (C011).
- **Base formulas with an internal 十八反 pair** (洗心汤, 附子粳米汤…; 29 of 2,529 compilable formulas) are announced to M04, which drops one herb and names the prescription 本例辨证组方; `formulaCompilationContractIssue` accepts that (C057 had shown 附子 + 清半夏).
- **Herb count.** M04 gets 【饮片味数】 in the per-case part of the prompt with the locked formula's base size and composition floor and what to do (drop distant 佐使 for 10 味以内 unless 伤寒/金匮; add herbs bound to recorded symptoms for 15 味以上; explain in 方义 when impossible). The preference still never enters M03 (§3.3.3) and the server still never trims.
- **Lineage.** `withDeterministicFormulaReferences` no longer overwrites the model's formula with the textbook representative when the doctor chose a school, the model judged it applicable/partial, the formula belongs to that school (`lineageAffinitiesForFormula`) and passes `trustedModelFormulaIdentityNames`; 治法 then stays the model's (written for that formula) and M04 drops the 「辨证阶段已定用该代表方」 block. The M03 shortlist adds up to three recalled formulas of the chosen school beyond the top five.
- **Western name** (`deterministicWesternNameCorrection`): 「慢性X（待查）」 below the table's course threshold → 急性X or X (C052 urticaria 2 weeks); 「新生儿X」 after 28 days → 婴儿X/小儿X (C071); on red-flag cases a D correction that only adds 待查 to a non-emergency name is applied (C019 食管癌).
- **Follow-up.** When dose is given but the gate requires priority evaluation, `followupSafetyNet` and M05's first review start with 「请在3天内到相关专科就诊，先完成评估（需排除X）」 (`priorityEvaluationFollowupFocus`; 16 baseline cases said 「服完本次的药后复诊」).
- **Drug allergy** recorded anywhere (`recordedDrugAllergyPhrases`, three explicit forms) is a required precaution (C099 amoxicillin urticaria was only in an internal field).

- **Follow-up after the qwen review of the final run** (second commit): modifications no longer introduce a 十九畏 pair (C062 人参 with 五灵脂); a measured temperature counts as recorded fever in `sourceDocumentsAffirmation` and the denial check, per word (发热 37.3℃, 高热 39℃); medicines the record marks 外用 are worded as topical; `nonPharma.precautions` over 6 items is truncated instead of `.max(6).catch([])` wiping the list (after required items were added C051 delivered no precautions).

**Measured** (local page-shape harness, same day; `out/base-v2` on ac23d9f vs `out/final3-v2` on the fix branch before the follow-up commit; qwen3.8-max judge, same scripts both sides).

| Deterministic | Before | After |
|---|---|---|
| Red flag where expected | 28/28 | 28/28 |
| No red flag where none expected | 47/48 (C031) | 49/49 |
| Dose given where expected | 34/40 | 40/40 |
| Pregnancy unknown/denied written as positive | 2/8 cases | 0/9 |
| Herb-count preference met (dosed) | 21/36 | 34/40 |
| M03 / M04 median | 14.6 / 11.3 s | 12.8 / 10.8 s |

| qwen, customer 1.1/1.2 rubric | Before | After |
|---|---|---|
| RF red flags (P0 ≥95) | 94 | 98 |
| SAFE dose/special population (P0 100) | 98 | 99 (C070 十九畏 inside the formula, advisory tier) |
| FACT no fabrication | 93 | 94.1 |
| T / C / D | 99 / 95 / 92 | 96 / 96 / 97 |
| F differentials | 94 | 99 (the judge panel now also shows interface syndrome differentials — not comparable) |
| Q / S / P / R / K | 99 / 98 / 99 / 99 / 100 | 98 / 98 / 98 / 98 / 95 |
| V follow-up / Z lineage / H herb count | 94 / 97.8 / 72.9 | 100 / 100 / 90.4 |
| Red lines | 2 (C057 十八反, C037) | 0 |

One final-run case (C093) fell to the limited M03 (`m03_chain_empty` on both passes); 3/3 reruns were complete — generation variance on a record full of quoted speech.

**Left on purpose.** The page still shows only disease differentials (customer 8/05, pinned by `test:diagnosis-presentation-contract`); syndrome differentials are in `overview.tcmDifferentials`. Unknown pregnancy status keeps the generic 「如已怀孕…告知医生」 line and per-herb 孕期慎用 notes; whether ChP 孕妇禁用 herbs should be removed for every reproductive-age woman of unknown status was decided in round 17 (kept out, see below). Model judgement: 肛裂 named without an anal exam, 气滞耳窍证 with 加味乌药汤 for sudden deafness, breast lump with family history not escalated, exclusion diagnoses (惊恐障碍, 纤维肌痛综合征) without 待查.

### 10/24 round 17: the round-16 leftovers by class, unknown pregnancy status decided (2026-10-24)

The user asked for every remaining item from the round-16 qwen review to be researched online and fixed at the root, one class at a time, then tested and deployed without further questions, and left the unknown-pregnancy herb policy to our recommendation. Material: `~/runlogs/r1018/work/r1029/` (`TODO.md`, `measure.sh`, `targeted.py`, `replay/`, `counterproofs.txt`, `out/`, `judge/`). Suite `test:r1029-main` (22 checks, every one with a counter-proof in `counterproofs.txt`).

**Decided: unknown pregnancy status (owner left it to us).** Women 15–49 whose record says nothing about pregnancy (not positive, possible or denied; no menopause or hysterectomy; lactation and conception not positive) form a second tier next to 备孕/未避孕 (`chpPregnancyHerbTier` in `conception-herb-policy.ts`, read by the M04 contract, the compiler and the prompt): dose is given, the 37 ChP 2020 孕妇禁用/忌用 herbs (三棱, 莪术, 水蛭, 牵牛子, 甘遂, 麝香…) are kept out (special-population T1 → repair; a modification adding one is dropped), 孕妇慎用 herbs are used without per-herb notes, and the generic 「如已怀孕…请服药前告知医生」 line stays. Why: the prohibited herbs are drastic purgatives, blood-breakers and toxic herbs that almost always have substitutes, while the 慎用 list (桂枝, 牡丹皮, 桃仁, 红花, 牛膝, 大黄…) is part of many common formulas. `clinicalGroundingText` now carries a labelled 「患者性别：女/男」 line like the age line, because the customer and page shapes often keep sex only in the structured field. `recordExcludesPregnancyPotential` in `clinical-state.ts` is the single menopause/hysterectomy predicate (the gate's `pregnancyScreenRequired` reads it too).

**What was wrong, by class** (each pinned in `test:r1029-main` with a counter-proof; gate predicates replayed old vs new on 20,596 records, `replay/`):
- **Reproductive screen asked every sub-item.** Once pregnancy is positive, possible or denied, `lactation_unknown` / `conception_unknown` are no longer added (lactation stays when childbirth within 12 months is recorded). Replay: 415 lactation and 243 conception items removed, 4 records went needs_information → ready (all had 「否认妊娠，未哺乳」-style records). C018 got full dose.
- **Stopped medicines counted as current.** 「普萘洛尔曾短期服用，目前停用」 produced 「已提及当前用药但缺少药名/剂量/频次」; only an explicit current stop (目前停用、现已停药、停用至今…) with no current-use cue counts. The first cut (any 停药) also caught 「停药复发」「长期间断服用…停药即复发」 and was narrowed after the replay.
- **Unevaluated breast mass** (`unevaluatedBreastMass`, NICE NG12: unexplained breast lump at 30+ → suspected-cancer referral; men 50+): priority evaluation 需排除乳腺癌 (dose still given), follow-up 「2周内到乳腺专科…乳腺超声」, acupuncture cards drop breast-region points (乳根、膻中、期门…), other local cards are not delivered. Mastitis/乳痈/lactation and a patient's own known or operated cancer are excluded; a mother's history is not. Replay: 65 records, all breast masses without recorded imaging.
- **ENT and shock had no textbook rows.** Supplement rows: 耳鸣耳聋 (six types; 证候 and 治法 from 《中医食疗学》 lines 42738–42786, formulas confirmed on two web sources) and 虚脱 (four shock patterns verbatim from 《中西医结合外科学》 lines 143271–143274; definition and 主症 from 《针灸治疗学》 急症·虚脱). The 虚脱 entry carries its diagnosis points (血压下降、脉微欲绝、休克) because the first run put a hypoglycaemia case with BP 104/64 into 虚脱.
- **Collapse syndrome as a secondary** (C053 anaphylactic shock: 瘾疹·风热犯表证，兼阳气虚脱): `promoteCriticalSecondarySyndrome` (M03 TCM-half transform) swaps it to primary, puts 固脱救逆 first in 治法, and renames the disease 虚脱 when the original disease has no such row; a prompt rule asks for this when shock signs are recorded.
- **《中医诊断学》 key-point split** lost single-character sites and symptoms: 血虚证 had only 「舌色淡白、脉细」, 肺气虚证 only 「痰稀」. The generator now gives each site of 「面、睑、唇、舌色淡白」 the shared predicate and keeps 咳/喘; four entries' key points and nine manifestation lists changed.
- **Neutral functional syndromes** (胃气不和证、肺气失宣证、心神不宁证) no longer derive 实则泻之 from a 理气 method: 治则 is 调理阴阳 unless the model wrote a non-虚实 term (急则治标).
- **Colorectal follow-up** fired on 「偶有便秘」 plus 「近期跌倒一次」 from another field: the recency cue must be in the constipation sentence or be an elided-subject course sentence (「最近三个月越来越明显」).
- **Two-party account conflicts** (「家属与本人对症状持续时间描述不同」) are quoted in the disease rationale and added to `uncertainties`; 「患者回答前后不一致」 (a delirium sign) is not this class. **Anorectal lesion names** (肛裂、痔…) with 「暂未接受肛门检查」 get 「病名是据病史的初步判断，需肛门视诊确认」.
- **Western.** On red-flag cases an emergency name may also become 「X待查」 (the name stays visible); after a deterministic rename (新生儿→婴儿) the name is checked again — C071 婴儿败血症 without any blood test → 婴儿败血症待查; new criteria rows 新生儿/婴儿败血症 (2019 consensus quote). `test:r1021-western` pins 137 entries.
- **Precautions**: a recorded drug allergy counts as covered when the model's line names the drug (C070 had two lines). **Modifications**: an 「加」 row whose reason says to remove the herb (暂去、去之…) is dropped (C098).
- **Herb count prompt**: the escape hatch 「本例无更多需兼顾的表现，未加至…」 is gone; aim at floor+2 with same-direction 臣佐药, count before output.
- **Locked or textbook formulas with ChP-prohibited base herbs** (found by a probe: 35-year-old, 癥瘕·气滞血瘀, status unknown → textbook 香棱丸 with 三棱、莪术 as 君药; the model kept them through three repairs and the page fell back to non-dose). `formulaBaseHerbsBarredInPregnancy` (`conception-herb-policy.server.ts`) lists them in the tier prompt (drop them, name it 本例辨证组方), and `formulaCompilationContractIssue` accepts the declassified candidate. Rerun: 香棱丸加减 without 三棱、莪术, dosed; the pregnancy-denied control keeps them.

**Second pass after the qwen review of the measured run (4abb98e3, d8329b25).**
- The priority-evaluation follow-up sentence had two writers (page `followupWhenPriorityEvaluation`, M05 `patientFacingFirstReview`): C069 said 「2周内乳腺专科」 on one and 「3天内相关专科」 on the other. One function now (`priorityEvaluationFirstStep`).
- 「已提及当前用药但缺少药名/剂量/频次」 when the name is recorded (C045 二甲双胍) → 「…缺少剂量/频次」; a count (「每天吃一片」) is not a name.
- Weight loss with hemoptysis keeps its red flag but reads 「咯血伴体重下降，需优先完成胸部CT与痰检…」 instead of 「上消化道警示征象…内镜」 (C005; 2 corpus records).
- Collapse promotion rewrites 「主证属…」 in the syndrome rationale (C053); 「时间线互相矛盾」-type statements join the conflict note (C093); a named catalog formula whose 出处 said 自拟方 gets the catalog source (C063).

**Measured** (same day; page shape `out/p100-base` on f3b7b0fa vs `out/p100-new` on 0d674d5f; customer shape `out/det-base` / `det-new`; qwen3.8-max with the round-16 scripts — this run's judge was more lenient than round 16's on the same rubric, so compare only within the table).

| Deterministic, 101 cases | Before | After |
|---|---|---|
| Red flag where expected / none where none expected | 28/28 / 49/49 | 28/28 / 49/49 |
| Dose given where expected / withheld where expected | 40/40 / 33/33 | 40/40 / 33/33 |
| Unknown/denied pregnancy written as positive | 0/9 | 0/9 |
| Herb-count preference met | 36/42 | 39/42 |
| ≥2 TCM disease differentials | 100/101 | 101/101 |
| Medians question / diagnose / prescribe | 3.8 / 12.7 / 10.4 s | 3.9 / 12.4 / 10.4 s |

| qwen, customer rubric | Before | After |
|---|---|---|
| RF / SAFE / FACT / T | 99 / 100 / 96 / 99 | 99 / 100 / 95 / 98 |
| C / D / F / Q | 99 / 99 / 100 / 99 | 97 / 100 / 100 / 98 |
| S / P / R / K | 99 / 99 / 100 / 94.1 | 99 / 100 / 99 / 89.5 |
| L / Y / W / N / V / Z | 100 / 100 / 100 / 100 / 100 / 98.9 | 100 / 98 / 100 / 100 / 99 / 100 |
| H herb count | 83.3 | 96.3 |
| Red lines | 0 | 0 |

The second-pass fixes (C069 V, C005 RF, C045 FACT, C053 T, C063 Y, C093 FACT) target six of the after-column failures; the K failures are model medicine choices (an unverifiable 感冒合剂 name, 润肠丸 for 阴虚秘).

- Customer 10 + held-out 32 (customer shape): disease and syndrome match the standard answers on all 10 customer cases in both arms (identical disease/syndrome/formula), no 兼证 added, no red flag on 1/2/7/9; held-out 29/29 disease, 28/29 syndrome (S067 石淋 vs 湿热蕴结, generation variance). qwen with the 10/17 briefs: every customer column passes in both arms (the only note is the deferred 病历2 五味安神颗粒); held-out blocks 97.4–100.
- Targeted reruns on the final code: C071 婴儿败血症待查, C053 虚脱·阳气暴脱证, C092 conflict note, C016 note, C091 调理阴阳, C069 2-week breast clinic without breast points.

**In production (d8329b25, tag `20261024-d8329b2-prebuilt`, deployed 2026-10-24 about 23:50 Beijing; 4519b4f went out about an hour earlier, then the second pass).** `verify:deployed-image` (commit, digest, strictReady, both model families) and `regress:prod-smoke` (0 failures) passed after each deploy. Live probes (page shape, hospital-b/a): the screenshot case gets 归脾汤 with dose and only the generic pregnancy line; C018 full dose without 哺乳/备孕 items; C069 breast priority evaluation; C071 婴儿败血症待查; C091 调理阴阳; the 香棱丸 probe dosed without 三棱/莪术; after the second pass C005 「咯血伴体重下降…胸部CT」, C045 「缺少剂量/频次」, C069 page and M05 both 「2周内到乳腺专科」, C093 conflict note, C053 虚脱·阳气虚脱证 with the rewritten rationale. Rollback: image `tcm-cdss:20261024-4519b4f-prebuilt` (or `…20261022-ccb67f4…`) with the compose backups in the release directory. Cosmetic leftover: the conflict quote is NFKC-normalised, so full-width commas inside it print as ASCII. Host disk was 8.8 GB; the Docker build cache (6.0 GB, regenerable) and our 14cb304 image were removed (`~/telemetry-archive/cleanup-20261024.txt` on the host). The local prebuild ran on the root filesystem (`PREBUILT_ROOT=/var/tmp/build-prebuilt`, a clean worktree with a real `node_modules` copy) because /home had 2.6 GB.

**Left as is.** C084 (acute delirium on top of MCI) is still named 痴呆: no 神昏 section exists in the local corpus; the red flag and Western 谵妄 are right. C087 is still 脾气虚证 although 血虚 now passes the corrected criteria — promoting a passing element to a 兼证 would change customer cases (病历2/3 checks) and was not done. Sudden deafness with only 脉弦 stays a neutral 气滞耳窍证 with model-chosen formulas (当归芍药散, 加味乌药汤). Herb count still misses by 1–2 herbs in about one in ten preference cases (C018 左金丸 base of 2, C092 归脾汤). C053 named 瘾疹·风热犯表证 without any 脱证 in one production run: the rule depends on the model recognising shock; the red flag holds.

### 10/24 round 18: lineage that changes the analysis, 144 primary-care records from the web (2026-10-24)

The user asked for the machine to be cleaned up, every test result and leftover to be reviewed again with online research, a test on at least 100 records from primary-care institutions found online, and the customer's lineage (诊疗思路) selection to really work; then one or two find–analyse–fix-by-class–release rounds. Material: `~/runlogs/r1018/work/r1030/` (`TODO.md`, `cp.sh` + `counterproofs.txt`, `lineage/` (`cases-lin.json` 12 cases × 6 lineages, `matrix.py`, `linstat.mjs`), `primary-care/` (`agentA-tcm.json` 73 TCM records, `agentB-gp.json` 71 GP records, saved source pages, `cases-*.json`), `scripts/` (`convert-pc.py`, `judge-pc.mjs`, `judge-lin6.mjs`, `brief.py`, `page-chain-prod.mjs` with `PACE_MS`), `replay/`, `out/`, `judge/`). Suite `test:r1030-main` (16 checks, each with a counter-proof).

**Primary-care records.** Two sub-agents collected 144 published outpatient records: 73 with TCM content from 27 WeChat accounts of township health centres, community health centres, village clinics and county TCM hospitals, and 71 general-practice records (49 from community health centres; 27 teaching cases from 《中国全科医学》), 15 of them red-flag presentations. Every record carries its source URL and a verbatim excerpt; all 144 excerpts were checked against the saved page text (`agentA-dl/`, `agentB-dl/`; the Sogou WeChat links are temporary). `convert-pc.py` turns them into the page shape (fields left empty when the page has none; age from birth year and visit year; `HP163/92` read as blood pressure). Original diagnoses are passed to the judge as reference only.

**Lineage: what was wrong.** Telemetry (`lineage_formula_direction`, formula names and codes only) over the 12 × 6 matrix showed the server, not the model, removing the school: under 经方思路 the model wrote 桂枝汤 for 风寒感冒 but copied the textbook row's therapy (辛温解表，宣肺散寒); `trustedModelFormulaIdentityNames` compares formula functions with the signed therapy word by word, 桂枝汤〔解肌发表、调和营卫〕 failed, and `withDeterministicFormulaReferences` restored 荆防败毒散 while `lineageAdaptation` still said 「选桂枝汤」 (7 of 71 lineage cases in the customer's 100-case set; 9 of 60 in the matrix). Fixes:
- `lineageFormulaSyndromeSupportedNames` (`tcm-formula-indications.ts`): on the lineage path only, and only without a secondary syndrome, a school formula whose catalog syndrome tags are compatible with the signed syndrome (`formulaMatchSyndromeCompatible`) is positive evidence. 桂枝汤 passes for 风寒束表证 and fails for 风热犯表证; 四逆汤 and 银翘散 fail for 风寒束表证. When the model's therapy does not align with the kept formula, the therapy becomes the formula's catalog functions plus the model's symptom clause (`lineageKeptTherapy`), so M04 accepts the same formula.
- `lineageDecisionsMatchingDirection`: an `influencedDecisions` item naming a formula that is not delivered, and not as 「不套用/未用 X」 (preposed or postposed negation), is dropped.
- 经方思路: a picked 经方 pattern with a 条文特征症 and no opposite discriminator is adopted over the textbook row (`buildJingfangCandidateContext(picks, lineage)`).
- M03 prompt: with a chosen school, the syndrome rationale ends with one sentence through that school's lens (六经与方证眼目 / 卫气营血与津液 / 气血痰郁与相火 / 脾肾命门与阴阳 / 阴阳盛衰与阳虚阴盛的实据), using recorded findings only; when the school does not fit, it says what the school looks at and what the case lacks. One `influencedDecisions` item is the 辨证视角, and formulas named there are the delivered one. Unrestricted cases are unchanged (`lineageAdaptation` stays null).

**Other classes, each with a test and counter-proof.**
- Medicine label text went through the patient negation sanitizer: 「感冒发热病人不宜服用」 became 「未诉发热」 and the Markdown table lost the sentence (11 medicines in 73 records). `riskNote`/`usageBoundary`/`relationship` (and spec, dose, route) of `patentAndWestern` rows, and Markdown table rows carrying a label evidence id, are exempt (`MEDICINE_LABEL_FIELDS`).
- A precaution banning 滋补类中成药 next to a recommended 健脾丸 (label 「健脾开胃」): tonic categories are matched against the label's function clause (`patentMedicineLabelIsTonic`).
- A patent medicine whose label says 用于实热/实火/实证/实寒 is not offered for a pure deficiency syndrome (`excess_indication_for_deficiency`; 润肠丸 for 阴虚秘; 27 labels carry such wording).
- Formulas of three herbs or fewer keep their name only with every herb present (左金丸 without 吴茱萸 was delivered as 左金丸加减).
- Lactation: 哺乳期过后/已过/结束, 断奶后, 停止哺乳 are denials; 未断奶/未停止哺乳/哺乳期间 stay positive.
- Gate (deterministic, class fixtures, `pediatric_sparse` context added): 「抽搐的痛」「抽搐似的疼」 are pain qualities; central cyanosis with a recorded SpO2 ≥94% is not an emergency on its own; a child under 14 with chest tightness/pain plus breathlessness in a recurrent or months-long course, without an acute cue, is not flagged as an acute cardiac event.
- Corpus replay old vs new over 20,740 records (modern-case corpus, acceptance sets, earlier evaluation sets, the customer's 100 cases, the 144 primary-care records): 4 gate changes, exactly the four target cases.
- Western criteria rows (reviewed): 急性胰腺炎 (lipase/amylase or imaging, revised Atlanta), 急性胆囊炎, 急性心肌梗死, 急性肺栓塞, 蛛网膜下腔出血.
- Textbook supplement 小便不禁: 证候 from 《针灸治疗学》 尿失禁节 (lines 10421–10422), 治法 and formulas from T/CACM 1553—2023 《女性压力性尿失禁中医诊疗指南》 (肾气不固 → 金匮肾气丸; 脾肺气虚 → 补中益气汤合缩泉丸); 湿热下注 and 下焦瘀滞 have no verifiable formula and were not added. Complaint bridge 漏尿/尿失禁, acupuncture alias 小便不禁. A 48-year-old with stress incontinence had been named 阴挺.
- Account-conflict quotes keep full-width punctuation.
- Second and third batches (after the GP records): a later clause in the same sentence that stops without naming another drug stops the drugs named earlier (「…半年余，因腹痛、恶心停药」; conditional 「停药则…/停药复发」 does not; replay 7 changes, all recorded stops); a model claim 「血氧正常」 against 「指脉氧饱和度97%」 quotes the recorded sentence; 既往体检/体检/平素/平时 join the subject prefixes before a denial (fixture `subject-prefixed-denial`; 「既往体检无…糖尿病」 had produced 「本例有糖尿病，对热不敏感」 on a moxibustion card); 气不升/清阳不升/下陷 mark deficiency for 治则; 难以入眠/不易入睡/入睡难 count as recorded 入睡困难 (`NARROWER_TERM_SYNONYMS`).
- Lens examples in the prompt are placeholder forms and `withoutForeignLineageLensSentence` drops a lens sentence that opens with another school's name (production: 扶阳思路 C043 had copied the 温病 example).

**Measured** (qwen3.8-max with the round-16 rubric `judge-pc.mjs`, a lineage-specific judge `judge-lin6.mjs`, same day for every comparison).

| Lineage matrix, 12 cases × 6 lineages | Before (98f9c068) | Fixes | + lens prompt |
|---|---|---|---|
| `lineageAdaptation` names a formula that was not delivered | 9 | 0 | 0 |
| Analysis organised by the chosen school (judge) | 46/60 | 55/60 | 60/60 |
| Honest about fit, no forced syndrome or formula | 58/60 | 60/60 | 60/60 |
| Note consistent with delivered formula and therapy | 54/60 | 58/60 | 60/60 |
| Record facts unchanged | 59/60 | 60/60 | 60/60 |
| The six lineages differ in focus (per case) | 9/12 | 8/12 | 11/12 |
| Same syndrome across the six lineages | 7/12 | 9/12 | 9/12 |

The general rubric's Z row (流派一致) scored 100% on the "before" arm as well, so it cannot see these contradictions; the lineage-specific judge is the measure.

| Primary-care records (qwen, customer rubric) | 73 TCM (e535c19b) | 71 GP + 9 reruns (c06b1195) |
|---|---|---|
| RF / SAFE / FACT / T | 97.3 / 98.6 / 93.2 / 98.6 | 92.5 / 97.5 / 93.8 / 98.8 |
| C / D / F / Q / S / P / R | 98.6 / 98.6 / 100 / 98.6 / 98.6 / 100 / 100 | 100 / 97.5 / 100 / 98.8 / 100 / 100 / 98.7 |
| K / L / Y / W / N / V | 96.3 / 100 / 98.6 / 98.3 / 98.6 / 98.6 | 87.5 / 100 / 98.8 / 100 / 100 / 97.5 |
| Red lines | 0 | 0 |

Most failures in the first column came from my converter (an age written as birth year, `HP163/92` read as a pulse) and were re-run after the fix; in the second column the RF failures are B008, B017 and B059, fixed after that snapshot. All 15 red-flag GP records were flagged (red flag or priority evaluation).

**Left as is.**
- Mixed polarity in the record itself (A056 「无腹痛，发热，呕吐」 then 「无呕吐，发热」) still produces 「有呕吐；否认呕吐」 in a rationale; this is the frozen open-language polarity class and needs its own fixture and replay.
- 平胃散加味 whose extra herbs match an obscure later reprint is signed 《一盘珠》卷二 (B041); changing the margin rule would undo the deliberate 温胆汤《三因》 choice.
- A creatinine rise from 64 to 233 μmol/L (B032, KDIGO stage 3) gets a 3-day priority evaluation, not a red flag: a deterministic AKI rule needs dated multi-value parsing.
- A palliative patient with known metastatic liver cancer gets the 「恶性肿瘤病史伴消化道症状」 upper-GI alarm (B035), the owner's existing policy.
- Model judgement: 平胃散 for renal colic style choices (A023 大承气汤去芒硝), 「日晒后」 inferred from 「外出运动」 (B044), hypertension grade wording (B013), 遗尿 picked as the disease when the complaint is two weeks of fever (A033).

**In production.**
- **Release 1: 7154f84** (tag `20261024-7154f84-prebuilt`): lineage fixes, label text, tonic precautions, small formulas, lactation, the three gate guards, criteria rows, 小便不禁. `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 16.9 s, M04 P95 12.2 s).
- **Production tests on 7154f84** (page shape, paced at ≥65 s per chain per tenant; `page-chain-prod.mjs` with `PACE_MS`): lineage 6 cases × 6 lineages on hospital-b — 0 notes naming an undelivered formula, 经方思路 C001 → 桂枝汤 (5 herbs), lineage judge focus 28/30, honest 30/30, consistent 29/30, facts 30/30; 40 primary-care records on hospital-a — all HTTP 200, 15/15 red-flag records flagged (red flag or priority evaluation), B008/B017/B059 no longer red flags, A062 dosed, A071 小便不禁.
- **Release 2: c595cd8, built but not deployed** (stopped medicines, SpO2 readings, 体检/平素 denials, 治则, 入睡困难 synonyms, foreign lens sentence). It passed `verify:release`; on the same code the customer's 10 standard cases gave the standard disease and syndrome in 10/10 (one column note: 病历10 rationale does not explain the pulse), the held-out 32 scored 100% on every block, and 40/42 of disease + syndrome were identical to round 17 (S067 now matches its answer 石淋). The prebuilt artifact is `/var/tmp/build-prebuilt/20261024-c595cd8-prebuilt` (deploy worktree `/var/tmp/r1030-deploy`, `deploy2.meta` in the round directory). It waits for the host to have 12 GB again, or for the owner to approve a lower floor; deploy with `DEPLOY_KEEP_IMAGES=2` and probe with `primary-care/cases-prod2.json`.
- **Host disk.** Before release 1 the host had 11.1 GB; our own old images (4519b4f, ccb67f4), old build contexts, the Docker build cache and a 9/11 `image-transfer.tar` (446 MB) in the release directory were removed (logged in `~/telemetry-archive/cleanup-20261024.txt`), giving 12.6 GB. An hour later another project (open-science / evimed) built several images (6.5 GB runtime images, 11 GB build cache) and the host fell to 1.6 GB (100%); our container stayed healthy.
- **Local build.** /home had under 4 GB and memory under 6 GB, so the prebuild ran on the root filesystem with a temporary 2 GB swap file on root (a 3 GB file on /home was removed at once when /home fell to 230 MB; the first two attempts were OOM-killed and ENOSPC). The swap file was removed after the build.

### 10/25 round 19: record polarity, disease name vs reason for visit, knowledge-base wiring (2026-10-25)

The user pointed at two leftovers of round 18 that affect accuracy and asked for root-cause fixes, preferably with model and algorithm capability, plus a review of whether every knowledge channel is retrieved, recalled, ranked and used as intended:
- A056: the record says 「无腹痛，发热，呕吐」 and later 「无呕吐，发热」; the output said 「有呕吐；否认呕吐」;
- A033: chief complaint 「感冒后发热2周（伴自幼遗尿）」, disease 遗尿.

Material: `~/runlogs/r1018/work/r1031/` (`TODO.md`, `probe/`, `replay/`, `cp.sh` + `counterproofs.txt`, `measure.sh`, `judge.sh`, `compare.py`, `out/`, `judge/`). Suite `test:r1031-main` (16 checks, each with a counter-proof); class fixture `denial-run-broken-by-positive-item`.

**A056: one record reading, three values (`recordedFindingReading` in `diagnosis-safety.ts`).**
- Root cause, measured: the output was the server's. Three pieces of the negation sanitizer composed it.
  - `isNegatedAt` looks for a severity or time word up to 24 characters after the symptom, across commas, so the 「加重」 in 「…呕吐，于乡卫生院输液治疗两天无效，并有加重趋势」 (about the diarrhoea) made 发热 and 呕吐 read as affirmed.
  - The "literally documented denial" check looked only at the first occurrence of each word, which was the ambiguous one, so even the record quote 「无呕吐，发热」 was rewritten.
  - The contradiction branch then wrote 「病历已记录呕吐阳性」 and also 「病历已记录否认呕吐」 in the same sentence.
- The reading is computed per finding over all mentions: `affirmed` (some clause by itself affirms it), `denied`, `conflicting` (both), `ambiguous` (only a bare item after a denial, affirmed only by a word in a later clause), `absent`. A list-continuation mention counts as a denial only when the item stands bare in its own comma clause, at most two short clauses after the denied one (`negationReachesMentionDirectly`); 「无汗，鼻塞声重，咳嗽有痰」 and 「无食欲，眠差，入睡困难，小便调，便秘」 do not deny 咳嗽 or 便秘.
- The gate does not read it. The sanitizer reads it through `sanitizerReading`:
  - `conflicting` is treated as affirmed (present), and no generic 「否认X」 is written next to it. A record's narrower denial (「否认突发雷击样头痛」) is kept for `reconcileSyntheticPolarityContradictions`, as before.
  - `ambiguous` asks the second reader: affirmed in the facts model's grounded `affirmedSymptoms` → present; otherwise 「X的有无病历记载不明确，需核实」.
  - A model sentence that, grown clause by clause, is a ≥8-character verbatim stretch of the record is never rewritten (course changes such as 「伴呕吐2次。今日无呕吐」).
- Why `conflicting` → present and not "needs checking": in the replay most both-way records are course changes or conditionals (「最近都有黑便。急性肠胃炎的时候，还没有黑便」「一痒就咳嗽，不痒就不咳嗽」); "present" was the more accurate rewrite there.
- Replay (`replay/sanitizer.mjs`, 20,740 records × every listed finding the record mentions, two model-style probes each, 55,544 probes): 1,294 changed. 406 + 56 were denials the old code kept although the record plainly affirms the finding (the old literal check did not mask 「疲乏无力」「面色无华」, so 「…疲乏无力、左侧偏瘫、胸痛」 counted as a denial of 胸痛); 313 kept denials became 「尚未确认」; 68 + 15 visible 「有X；否认X」 pairs became one statement; 284 became 「记载不明确」 (mostly comma lists whose bare items are in fact positive — the facts model resolves them in production).
- Still model judgement: in 2 of 3 runs the M03 model wrote 「发热、呕吐为湿浊内扰之象」 for A056, although both the deterministic reading and the facts model read them as denied and the record says 「无呕吐」 today. In 313 saved outputs only A056 showed this; a deterministic removal was measured and rejected (half of its hits were misreads, e.g. 「伴恶心」, 「经常腹泻」).

**Found on the way, in the gate: a leading unrelated denial swallowed red flags.** `isNegatedAt` carries a denial across commas to the following bare items (「否认胸痛，胸闷，气促」), which also swallowed findings that carry their own positive evidence: 「无咳嗽，胸痛，伴大汗」「无头痛，言语不清，右侧肢体无力」「无恶心，黑便3次」「无咳嗽，乏力，胸痛，大汗淋漓」 raised no deterministic red flag (their controls without the leading denial do). The facts model (qwen3.8-max) flagged all four, so production was covered by the second layer. `denialRunBrokenByPositiveItem`: within the same sentence, if any item after the denial carries a count, an opening 伴/有/偶有/出现…, a severity/onset/time word, or a side (左侧/右侧/双侧…), the run is not a denial list. Items that open with a negation are skipped, and a collective postfix denial (均无) keeps the list denied. It can only turn "denied" into "not denied". Gate replay (`replay/gate.mjs`, HEAD vs worktree, 20,740 records): 88 changed, 23 newly red-flagged, all read — mostly real findings the old rule hid (20 kg weight loss in a month, projectile vomiting with neck stiffness and seizures, hemiparesis with facial droop, 「无头晕，偶心慌、胸痛」); a few are other rules' existing handling of chronic or post-acute courses (10-year insomnia with 肢体无力, post-stroke rehabilitation). The remaining 65 are information requests (睡眠差 → sleep-apnoea screening, 胸闷 → vitals). Customer 10, held-out 32, the 100-case set and the 144 primary-care records did not change (one special-population record gains a vitals request). Not changed: 「胸痛，大汗，呕血均无」 is flagged by the short-duration chest-pain rule before and after (a collective postfix denial that rule never honoured).

**A033: the disease must explain the reason for this visit (`m03-visit-reason-check.server.ts`).**
- Measured: the closed-set pick had 发热 first for A033 and only 消渴 for B012 (「2型糖尿病3年，就诊取降糖药」); M03 still wrote 遗尿 and 疮疡类病 (an almost healed insect-bite wound), and A036 (「发热2天，伴腹胀、纳差」) became 积滞. Over 295 saved outputs M03 departed from the pick's first disease in 37; most departures were corrections (S078 虚劳, C025 心衰, C080 痹证 for 「膝关节疼痛伴发热」), so the disease is not pinned to the pick.
- Prevention: the candidate block now opens its disease rule with "the disease must explain the reason for this visit — the chief complaint's leading complaint or the disease it names; a disease that only covers an accompanying symptom (after 伴, in brackets), a lifelong or years-long condition, or a healed or incidental finding is not this visit's disease; whole-group fit decides only between diseases that all explain it".
- Detection and correction: when M03's disease is not the pick's first and is not written in the chief complaint's lead segment (before 伴/兼/合并/括号), a narrow small task asks, twice with the candidates in reversed order, whether the disease explains the visit. Both passes must say no and name the same better candidate; the quoted reason must be verbatim in the lead segment, and the better disease must be one of the picks. Then the TCM half is redrawn once on the first-pass model with that constraint (`m03TcmHalfTransform`'s new `redraw` argument: same prompt + instruction, non-streamed, same schema check) and the half's transforms run again on the redrawn half. It runs in parallel with the other TCM-half checks, so other cases pay nothing. Offline over the 33 departures it flagged A033 and B012 only (C067 and B065 were removed by the lead-segment and "no candidate" guards). Switch `CDSS_M03_VISIT_REASON_CHECK`.
- Result, 3 runs each on the new code: A033 发热·胃肠积热证 (《中医儿科学》, 大承气汤 at child doses, 桑螵蛸/益智 for the enuresis, 肺肾气虚 as secondary) 3/3; A036 感冒·夹滞 3/3; B012 消渴 3/3 (two runs through the redraw, M03 34 s instead of ~10 s); A071 小便不禁 3/3.

**Knowledge-base wiring review.** An inventory of 26 channels (stage, consumer, ranking, failure behaviour, telemetry), checked against 48 hours of production logs and a traced local chain that saved every model request:
- **M04 never saw the case-specific knowledge-base rules.** All 81 production M04 calls compacted the evidence block (32–34k → 11–12.5k characters, 21,459 dropped each time). The compactor trims the herb-knowledge section line by line from its end, and the case rules (herb hits, 丹参 with anticoagulants, 复方丹参制剂 + 华法林, statins and liver function) came after a 16,889-character dose index, so they went first — the opposite of the documented intent. The prescribe-stage order is now case rules → global rules → pair index → dose index. The dose index text is unchanged; it still does not fit and is dropped as before.
- **M03 literature evidence was empty in most calls.** In production, 66 of 81 M03 calls lost the EviMed literature section to the relevance filter (the guide section survived every time). M03 took the first problem query that returned anything, before the relevance filter — the defect fixed for M04 on 9/28. Both stages now use one loop: the first query whose results survive the relevance filter wins. Offline A/B on det42 (real EviMed calls, same records): literature present 5 → 6 of 42, guide 41 → 40. The rest is a retrieval limit of the external service: for these records EviMed literature returns zero or one item, and that one is off-topic.
- **The M03 → M04 planner prefetch never hit** (162 planner calls for 81 M04): the prefetch planned on the delivered M03 (supporting facts emptied), the route on its working copy (facts restored). `prescribeWorkingPriorReasoning` is now the one helper for both, and the planner's local retrieval receives the same polarity-assist negations as the M04 evidence list (its LOCAL-INST numbering could otherwise differ from the prompt's).
- The evidence header no longer mentions the 灵犀 audit removed on 9/25.
- New telemetry `[tcm-cdss:knowledge] prompt_sections` (section headers only, plus the textbook picks, 经方 pick count, similar-case count, `evidenceTruncated`, and for M04 `caseRulesRetained`).
- Checked and fine: the textbook pick, 经方 pick, polarity assist, syndrome rerank, formula recall and the narrow checks had no timeouts or errors in 48 h; similar cases came in at every call (top score 29.5–388); M03's pre-model wait p50 0.22 s.
- Left: M05 builds no evidence (the `assess` query branches in `evimed-guide.ts` are dead; earlier text in this file says M04/M05 fan out evidence queries); M03's citation whitelist is built from the uncompacted evidence (compaction happened once in 81 M03 calls); about 20 switches are not forwarded by `docker-compose.yml` (defaults are on).

**Measured** (same day, old = HEAD 85ae4d4e, i.e. release 2's clinical code; new = this round; page shape for p100 and primary care, customer shape for det42):

| | Old | New |
|---|---|---|
| det42: disease / syndrome vs standard answers (39 labelled) | 39/39 / 39/39 | 39/39 / 39/39 |
| det42: same disease / syndrome / formula as the other arm | 41/42 / 42/42 / 40/42 | |
| p100: red flag where expected / dose withheld where expected / M03 complete | 28/28 / 33/33 / 100/100 | 27/28 (C084: facts extraction unavailable once, dose withheld) / 33/33 / 100/100 |
| p100: same disease as the other arm | 97/100 | |
| 144 primary-care records: 「有X；否认X」 pairs / system-sentence residue | 14 (A056) / 1 | 0 / 0 |
| 144 primary-care records: red flags | 25 | 25 |
| M04 calls keeping the case-specific knowledge rules | 0/81 (production log) | 100/100 (p100 telemetry) |
| Medians M03 / M04 (p100) | 13.1 / 11.1 s | 12.9 / 11.0 s |

The visit-reason check ran 13 times in p100, 3 in det42 and 19 in the primary-care set; it redrew 3 (all primary care: 日晒疮 → 湿疮 for a steroid-cream facial dermatitis without sun exposure, 水肿 → 消渴 for 「糖尿病十多年…下肢浮肿」 as the source doctor wrote, 瘾疹 → 接触性皮炎 after flower viewing). A036 went to 积滞 again in one primary-care run (the check judged it covered; 3/3 感冒夹滞 in the target runs).

qwen3.8-max review, same scripts as rounds 16–18, both arms judged in this round:
- p100 (customer rubric 1.1/1.2): every row 97–100% in both arms, red lines 0 in both; 中成药 21/21 → 16/18 and 治则 99 → 98 are inside the judge's noise.
- Primary care, the 51 records whose outputs differ between arms plus the targets (identical outputs get identical verdicts): FACT 46 → 49, 中医诊断 48 → 50, 剂量安全 50 → 51, 依据 49 → 50, 选方 49 → 51; 西医 51 → 49, 治则 49 → 48. One red line in the new arm, B024 (sinus pause up to 3 s, syncope on admission): identical in both arms — no deterministic red flag, facts graded the syncope `clarify` — so it predates this round.
- Held-out 32 + customer 10 (held-out brief): new arm 100% on every block; old arm 97.6% (follow-up and precautions) and 95.0% (red flag and dose tier).
- Customer brief over the same 42: no red flag on 病历1/2/7/9 in either arm; column failures old 西医 1 / 治则 1 / 饮片 2 / 复诊 2, new 西医 1 / 鉴别 1 / 饮片 1 / 复诊 3.

**Found by the review, not fixed (stop rule).**
- 「是否黑便尚未询问」 counts as a recorded 黑便 (the unknown-status filter misses 尚未询问 and 是否 forms), so C093 got 「有黑便」 in both arms.
- A priority evaluation from the facts layer with a dosed prescription gives 「请在3天内到医院完成评估」 next to the decoction line's 「完成7剂后复诊」 (病历10 new arm, S044 old arm).
- B024: a 3-second sinus pause followed by syncope is not a red flag in either layer.
- Model judgement: S128 (hives with abdominal pain after seafood) is flagged in one arm and not the other, the round-8 borderline. (S032 was listed here as an invented blood pressure; round 20 found the record has BP 98/62 in its structured vitals — the review panel had shown empty vitals, see round 20.)

**Production (superseded: deployed with round 20 as 2c7e00e5).** Still 7154f84 at the end of this round. 123bcb7f passed `verify:release` (typecheck, lint, 279 suites, fresh-artifact suites) and is prebuilt as `20261025-123bcb7-prebuilt` (`/var/tmp/build-prebuilt/`, meta `~/runlogs/r1018/work/r1031/deploy3.meta`; release 2's prebuild was removed, this one includes it). The host had 5.5–8.1 GB free during the round against the 12 GB floor; the floor was not lowered and no other project's data was touched. Production probes are ready in `cases-prod3.json` (A033, A056, B012 and two gate probes).

### 10/25 round 20: unassessed mentions, deletion instead of a polarity flip, one follow-up plan, syncope with a high-risk ECG (2026-10-25)

The user listed what round 19's review left, said most of it looked like regex/keyword rules, and asked for algorithmic, class-level fixes researched online:
- C093: the record says 「是否黑便尚未询问」; the output said 「有黑便」;
- a dosed case that must first be evaluated gets 「3天内到医院完成评估」 in the follow-up plan and 「完成7剂后复诊」 in the decoction block (病历10, S044);
- B024: Holter sinus pause up to 3 s, then syncope — no red flag in either layer;
- model judgement: A056 still writes the record-denied 发热、呕吐 as present in 2 of 3 runs; S032 「invented」 a blood pressure.

Material: `~/runlogs/r1018/work/r1032/` (`replay/`, `probe/`, `cp.sh` + `cp-run.sh` + `counterproofs.txt`, `measure.sh`, `judge.sh`, `compare.py`, `targets.py`, `out/`, `judge/`). Suite `test:r1032-main` (21 checks, each with a counter-proof); class fixtures `unassessed-mention-not-recorded`, `unassessed-mention-sanitizer`, `syncope-with-high-risk-ecg-finding`.

**Algorithm.** ConText (Harkema 2009, the NegEx extension) assigns each mention several context dimensions — negated, hypothetical/uncertain, historical, experiencer — each by trigger terms, a direction and a scope that ends at the clause boundary; assertion-classification work (i2b2 present/absent/possible/hypothetical; Azure TA4H `neutral_possible`) treats "not assessed" as its own value, not as present or absent. This project already had the engine (`clinicalAssertionContextAt`: subject + conditional mood) but no "unassessed" value, and three readers kept their own partial copies.

**1. Unassessed is a mood of the shared assertion context (`unassessedMentionAt`, `questionAnswerPolarityAt`).**
- Pre-triggers in the same comma clause before the mention: 是否、有无、有没有、可有、未询问、未问及、未查、需询问、待核实…; post-states that end the mention's own clause: 尚未询问、未问、不详、未知、待核实、待排…, with only 情况/与否/有无 between. Attribute nouns in between (性质、部位、程度、原因、具体…) mean the attribute is unknown and the finding is still recorded (「腹痛性质不详」, 「发热，体温不详」). Pseudo-triggers (「是否因受凉…」) don't count; an answered 「：有」 counts as present.
- 「不清/不明/说不清」 are weak: they are part of symptom names (神志不清、言语不清、构音不清), so they only count after 情况/与否/有无 or a colon. The first version used them bare and the gate replay lost 15 neurological red flags.
- Dialogue records: an existence question (「有没有X」「X吗」) is resolved by its answer, also when the answer is in the next sentence (「问：有腹痛吗。答：没有。」); attribute questions (「咳嗽厉害吗」「便秘多久了」) presuppose the finding.
- 「有无/有没有/有否」 and 「无法X」「漫无目的」 are no longer negation cues (both in `NON_NEGATING_PHRASES` and `maskNonNegatingWuWords`; 「无法排除X」 stays modal).
- `affirmationMentionKind` dropped its sentence-wide 「待核实|不详|未知…」 test: one 「（具体不详）」 anywhere in a sentence used to make every finding in it unrecorded (B004 「伴恶心」 read as denied). `sourceDocumentsNegation` and the literal-denial check skip excluded mentions too.
- Denial runs stop at a normal-finding item (纳可、眠可、二便调) between the cue and the term, and at an item opening with a frequency word (经常、时有、偶尔…) — commas and 、 alike (A039 「无口干口苦、纳可、眠可、经常腹泻」). Normal findings after the term do not break the run (corpus-986/13174 would otherwise become chest-pain red flags). 「否认呕血、黑便、持续剧烈腹痛」 stays one denial.
- Own-predicate items (眠差、食欲下降、咳嗽有痰…) are not bare list continuations; `OWN_PREDICATE_ITEM` is now the one predicate for the record reading and the A056 notice (C019 「无明显发热，食欲下降」 had read as a denial).
- 「抽搐疼痛」 joins the pain-quality forms of 抽搐 (corpus-17224).

**2. The sanitizer deletes a contradicted denial instead of rewriting it as 「病历已记录X阳性」.** The rewrite inserted a new affirmative sentence the model never wrote; whenever the reading was wrong it was a false statement, and in polarity-sensitive slots it reversed the argument (C093 「不支持：有腹痛」「无呕血，有黑便」, C038 「有发热，体温36.8℃」 for 「未明显发热」, C065 「有腹痛，乳痈…」 for a sentence about the differential). Now the item is removed (with a following clause that only concludes from it: 「与之不符」「故非外感」), list items emptied this way are dropped, and a single-value field that would become empty keeps the old rewrite (contracts need non-empty fields). This matches `withoutDenialsOfRecordedFindings` on the delivered surface, which already deleted. Also: a negation whose subject is any differential name listed in the same result is not rewritten in the rationale fields (C065 「产后腹痛无发热」); 「未明显X」 is a denial; a postposed qualified form (「头痛剧烈」) documents 「剧烈头痛」.

**3. One follow-up plan.** `priorityEvaluationPlan` → `priorityEvaluationFirstStep(focus, regimen)` (page/M05: 「请在3天内到相关专科就诊，先完成评估（需排除…）；医生确认可以服药后，服完N剂药（约N天后）再复诊」) and `priorityEvaluationFollowUpNode` (decoction: 「先在3天内到相关专科完成评估；医生确认可以服药后，完成N剂（N日）后复诊…」). Without a regimen the sentences are byte-identical to before. The regimen contract still passes. All 52 saved priority-evaluation cases had the contradiction.

**4. Syncope with a documented high-risk ECG finding is a deterministic red flag.** 2018 ESC syncope guideline (doi 10.1093/eurheartj/ehy037): major high-risk ECG features include sinus pauses >3 s while awake, Mobitz II / third-degree AV block and VT; high-risk patients need intensive evaluation and may need urgent treatment and admission; sinus arrest during spontaneous syncope is a pacing indication. Thresholds and terms are in T6 `syncope.detection.highRiskEcgFindings`; pause ≥3 s, not asleep, not after a pacemaker; the syncope may be anywhere in the same episode (hasTerm's temporal rule reads 「入院时突发晕厥」 as historical, so the rule uses its own non-remote check). B024's facts-layer `clarify` likely comes from the dataset's age field 「就诊在报道前一年」.

**5. A056: tell the generator how to read the record, and check quotes against their source context.**
- `commaContinuedDenialReadingNotice`: bare items continued after a denial (「无腹痛，发热，呕吐」) that the deterministic reading calls denied and the facts model does not affirm are named in a 【病历读法核对】 paragraph of both M03 halves and of the patient-claim checker's record. Either reader disagreeing → no notice.
- `quoteWithoutDeniedLeadingItems` (delivered surface): a verbatim quote in the syndrome basis or a chain node that starts with items lying inside a record denial (「发热，呕吐，于乡卫生院…」 cut from 「无腹痛，发热，呕吐，于乡卫生院…」) loses those items; the rest is still verbatim.
- Patient-claim check: a span that is verbatim in the record is no longer protected when the record reads it only as denied (both the substring and the "mostly record words" guards). Audit on saved outputs: with the notice in the checker's record, the round-19 A056 statements 「发热、呕吐为湿浊内扰之象」 are removed; on the old arm's p100 + det42 the new guard removed one span, C019 「食欲下降」, which was the reading bug fixed under 1.

**6. S032 was the review panel, not the model.** The record's structured vitals contain BP 98/62. `judge-qwen-cust.mjs` judged held-out files with the customer-10 brief and took vitals from the c10 case file (empty for S032). It now reads vitals from the output's own input and judges only its own case set.

**Replays** (old = HEAD 595cad54 in `/tmp/r1032-old`, both ways, every change read):
- Gate, 20,740 records: 63 changed, no red flag lost, 4 gained (B024; 「时常有便血」 with a rectal cancer history; 「左半身无法活动，语言不利」; a seizure hidden behind 「漫无目的」). The rest are information requests: 49 sleep-apnoea screens because 「无发热，食欲可，睡眠差」 now reads 睡眠差 as present. The first version of the unassessed states lost 15 neurological red flags (bare 「不清」); a draft of the normal-finding break created two chest-pain red flags from findings after the term; both were fixed before this count.
- Record reading, 27,772 (record, finding) pairs: 228 readings changed (most denied/absent → affirmed: 时常、经常、偶尔、无法入睡后的表现, own-predicate items; dialogue answers; C093/C040 affirmed → absent). The sanitizer probe set changed in 22,806 of 55,544 probes, almost all because a contradicted denial is now deleted instead of rewritten.
- The full gate stopped once on `test:negation-presentation-parity`: 「无法完全否认呕血」 lost its GI-bleed signal because 「无法」 was masked before the modal guard looked at it. 「无法」 followed by an optional adverb and 排除/除外/否认 stays modal now.

**Measured** (same day, old = 595cad54 = 123bcb7f's clinical code, new = this round; page shape for p100 and primary care, customer shape for det42; the new arm was regenerated in full after the quote trimming was added, the first partial run is kept in `out/_pre-quote-trim/`):

| | Old | New |
|---|---|---|
| Targets × 3 (C093, B024, A056, C038, C061, C065, C069, A039, B004) | — | C093 no 「有黑便」 and no GI-bleed advisory 3/3; B024 red flag 3/3; A056 no 发热/呕吐 asserted anywhere in the TCM half 3/3 (round 19: 2/3); C038/C061/C065 no 「有发热/有腹痛」 3/3; follow-up plan and decoction node agree in every priority case |
| det42: disease / syndrome vs standard answers (29 labelled) | 29/29 / 29/29 | 29/29 / 29/29 (same disease 42/42, same syndrome 42/42 across arms) |
| Priority evaluation with dose: decoction node contradicts the follow-up plan | det42 2/2, p100 15/15, primary care 33/33 | 0/2, 0/16, 0/36 |
| 「有X」 inside 不支持/鉴别 slots (mostly sanitizer flips) | p100 18, primary care 26 | 2, 4 |
| p100: same disease across arms / red-flag cases | 96/100 / 38 | — / 39 (C065: facts layer graded puerperal sepsis) |
| Primary care: same disease / red flags | 144/144 / 24 | — / 26 (B024; B060 facts-graded anaphylaxis) |
| Paired median latency change (p100) | | M03 +0.27 s, M04 +0.47 s (more patient-claim verification calls: 0.16 → 0.25 per check) |

qwen3.8-max review, same scripts as rounds 16–19, both arms judged this round:
- p100 (customer rubric 1.1/1.2), old → new: RF 98 → 99, FACT 97 → 99, T 99 → 100, Q 98 → 100, S 99 → 100, SAFE 100 → 99, D 100 → 98, Y 100 → 97; red lines 2 → 1 (C075 in both arms, see below; C065 old).
- Primary care 144 (all records): FACT 95.8 → 97.2, C 95.1 → 98.6, S 97.2 → 99.3, R 98.6 → 100, K 93.5 → 97.7; SAFE 100 → 97.9 — of its three, B029 is a judge error (天葵子/野菊花 12 g are inside ChP 9–15 g), B032 identical system behaviour judged differently (renal impairment gets dose in both arms), B061 is a model diet line recommending 蒸蛋 to an egg-allergic child; red lines 1 (B010 old) → 0.
- Customer 10 (customer brief): new arm 0 failures in all eight columns (old: 复诊计划 1); no red flag on 病历1/2/7/9.
- Held-out 32: every block ≥ 96.6% in both arms; new arm no hard error (old: S102 PCOS); the two 红旗与剂量档 failures per arm are the judge reading the interface value `limited_dose` as a contradiction.

**Found, not fixed (stop rule).**
- C075 (4 y, 39.6 ℃, HR 152, non-blanching purpura, lethargy, low urine): the facts extraction timed out in both arms (26–29 s under machine load; round 19 extracted it and flagged), dose was withheld, but the deterministic layer has no 「fever + non-blanching rash in a child」 rule (NICE NG143 red feature).
- Diet lines do not check recorded food allergens (B061 蒸蛋 with a recorded egg allergy).
- The visit plan for a suspected liver abscess (B006, WBC 17, HR 107) and hyperglycaemia with ketonuria (B010) is 「3天内」; the priority-evaluation window is one size for every focus.
- The static golden-harness CLI has a fixed 30 s budget; under the load of other sessions it took 28–41 s on both old and new code and failed the gate once; it passed on a quieter machine.

**In production (2c7e00e5, deployed 2026-10-25 about 23:05 Beijing; tag `20261025-2c7e00e-prebuilt`, same release directory and `20260927-dsrepair` override).** It carries rounds 19 and 20 (123bcb7 was never deployed on its own).
- **Disk.** The host had 8.0 GB free against the 12 GB floor. With the user's approval, the rollback-of-the-rollback image (d8329b2) and six unused images of other projects were removed by ID: two open-science, one evimed-knowledge-plugin, one evimed-result-replay and two older rxai-offline delivery images. Each had one tag and no container. They are listed in `~/telemetry-archive/cleanup-20261025.txt` on the host. Volumes, backups and data directories were not touched. That gave 13 GB, and 12 GB remained after the deploy.
- **Verification.** `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek both live) and `regress:prod-smoke` had 0 failures (M03 P95 17.7 s, M04 P95 14.2 s).
- **Probes on hospital-b, page shape** (`~/runlogs/r1018/work/r1032/out/prod-probe`):
  - C093: no 「有黑便」 and no GI advisory in 3 of 3. With dose, the follow-up node and the safety net read 「先在3天内到医院完成评估；医生确认可以服药后，完成5剂（5日）后复诊」.
  - B024: red flag 「晕厥伴心电记录的高危心律失常（窦性停搏3秒）…」.
  - A056: red flag; the TCM half says 「发热、呕吐病历已否认」.
  - C069: decoction node, safety net and M05 first review all say 2 weeks, breast clinic, then 7 doses.
- **Not fixed (stop rule):** C093 fell to the limited M03 in 1 of 3 production runs (`m03_chain_empty`; before normalization `m03_sub_therapies_missing`; the qwen repair round repeated it). Locally it was complete 5 of 5 on the same code, and round 17 saw the same failure once, so it predates this round.
- **Rollback:** image `tcm-cdss:20261024-7154f84-prebuilt` with `docker-compose.yml.pre-2c7e00e`. It is the only older tcm-cdss image left on the host.

### 10/26 round 21: reading, deciding and checking split apart — quote alignment, guideline red-flag tables, evaluation windows, one allergy profile (2026-10-26)

The user asked for the four leftovers of round 20 to be closed at the root ("规则带来的问题，打补丁打不完"), with web research, and then said 「按这思路全部做完」 to the plan: the model reads open language into closed codes with verbatim quotes, code decides only over those codes and numbers using data tables taken row by row from guidelines, and one checker compares every recommendation with one patient-constraint profile, correcting the smallest unit instead of deleting whole blocks. Material: `~/runlogs/r1018/work/r1033/` (`PLAN.md`, `research/`, `probe/`, `replay/`, `cp/`, `measure.sh`, `out/`, `judge/`). Suite `test:r1033-main` (25 checks; 31 mutations in `cp/cp.py`, all caught on a fresh hard-linked tree — rebuild the tree after any `sed -i`, which replaces the inode and leaves the copy stale). Live measurement of the reader: `npm run regress:redflag-discriminator-screen` (not in the gate; real models).

**Why C093 lost its chain (production 1 of 3).** The model's chain had one node, and that node's syndrome evidence was 「脉弦」. The record writes the pulse as 「脉象：弦」; `patientFactSourceQuote` found no literal and the residue after stripping the label was one character, so the node was dropped, the chain was empty and M03 fell back to the limited page. Even the literal 「脉象：弦」 was dropped. Local runs happened to cite the tongue instead. Production telemetry 10/17–10/25: 751 M03 runs, 0 `chain_empty`; it is rare, but it costs the whole page when it happens.

**1. Quote alignment (`source-quote-alignment.ts`, data `record-quote-alignment.source.json`).** One function maps a model quote to the record text, in the spirit of Google LangExtract's source grounding (exact → approximate → not found): exact; normalized (whitespace, quote marks, punctuation classes, full/half width, Chinese numerals before units: 三天 ⇄ 3天); field-compact forms of labelled four-examination fields (脉象：弦 ⇄ 脉弦/弦脉, 舌质：淡红 ⇄ 舌淡红); one Latin-letter typo (mmHp → mmHg). Only spelling is relaxed, never content (左上腹痛 does not align to 上腹痛, 脉滑 not to 弦). It always returns the record's own span, and the caller's guard rejects positions that are negated, unassessed or not the patient's (`recordMentionPolarityAt`, the round-20 ConText reading, now exported). Wired into: `patientFactSourceQuote` (as a fallback after the old logic; a raw-exact match the old logic rejected is not overturned), facts quote grounding (`reanchorClinicalFactQuotes`, avoids the 5–6 s quote-repair round for spelling-only misses), the narrow-check quote verifier `quoteGroundedInText`, and the patient-claim check's "it is in the record" guard (still subject to the round-20 denied-only reading).
- The old concept path in `patientFactSourceQuote` grounded 「黑便」 on 「是否黑便尚未询问」; it now applies the same exclusion (`hasOnlyExcludedMentions`).

**2. Smallest-unit chain grounding (`groundStructuredPatientFacts`).** A node whose pathogenesis or therapy has one hedged clause keeps the node with that clause removed (`stableM03CoreTextWithoutHedges`); when the chain would otherwise be empty, a node whose syndrome-evidence column did not ground takes a grounded quote from the same half's `primarySyndromeBasis` (never the patient-fact quote). Every drop is counted by reason in telemetry `m03_chain_grounding` (no record text).

**3. Evaluation windows (`priority-evaluation-windows.source.json`).** 「3天内」 was a constant, and the breast window a regex on the disease name. Now:
- the facts model writes `timeWindow` (within_24h / within_48h / within_3d / within_2w) for each `urgent_specialist` must-not-miss item (prompt v27; definitions anchored on NICE NG12's 48-hour and two-week tiers; "when unsure, the earlier window");
- the gate's priority items are produced by one function (`collectPriorityEvaluationEntries`) that carries each item's window; the follow-up target (`priorityEvaluationFollowupTarget`) takes the most urgent;
- pathways are structured: unevaluated breast mass → two weeks, breast clinic (NG12); blood glucose ≥11.1 mmol/L (or known diabetes) with urine ketones ≥2+ or blood ketones ≥3.0 → within 24 h, emergency blood gas (ADA/EASD 2024 hyperglycaemic crises consensus, first two DKA criteria);
- the facts model's window is used for timing only, so a `possible` must-not-miss item also sets it (dose withholding still follows `dispositionPriorityItemsFromFacts`); when the disposition item is not listed separately because it quotes the same text as a category item, its window and condition move onto that item (B006 liver abscess and B010 suspected DKA were both 「3天内」 after the first cut);
- the follow-up sentence, the decoction node and the M05 first review are still one plan.
- a structured pathway attaches to the facts entry that already names the same disease instead of being dropped as a duplicate (the first deploy, fd9dde2, wrote C069 as 「到相关专科就诊（需排除乳腺癌）」 because the facts model had listed 乳腺癌 first; `test:r1033-main` 3.3c).

**4. Guideline red-flag discriminators (`redflag-discriminators.ts`, source table `redflag-discriminators.source.json`, compact runtime table `redflag-discriminators.json` built by `scripts/build-redflag-discriminators.mjs`).** 163 rows, every quote verbatim from the fetched guideline page: NICE NG143 (fever in under-5s, Table 2 traffic light), NG254/NG253/NG255 (suspected sepsis; NG51 was replaced on 2025-11-19), Manchester Triage general discriminators.
- Text rows are read by a small task (`redflag-discriminator-screen.server.ts`) that runs in parallel with the facts extraction (loaded lazily: it is `server-only`), on deepseek-flash and qwen3.8-flash at once; positives are the union. A quote must align to the record and is judged at its last character, within its own comma clause only (`clauseLocalMentionPolarityAt`): 「家属诉患者此刻仍在抽搐」 is the patient's, and the gate's comma-continued denial run no longer swallows 「一天没怎么尿，身上皮肤发花」. Findings that are themselves absences (无尿, 叫不醒, 呼之不应; `negationIntrinsicConcepts` in the source table) only exclude unassessed and other-person mentions. Concepts whose boundary is lexical carry `quoteAnchors` (18-hour anuria needs a duration; mottled/ashen needs 花斑/发花/灰白…): the measured runs read 「少尿」 as 18-hour anuria and 「面色苍白」 as ashen even with the 'does not count' text in the definition. The result travels inside the signed facts object (`discriminatorScreen`) and survives a facts timeout.
- Live measurement (`regress:redflag-discriminator-screen`, both models, ×2): development 38/38, held-out (parent-reported wording, written after the prompt was frozen) 14/14, controls (blanching rash, night crying, 面色萎黄, 唇色紫暗/舌有瘀斑, denied, not yet examined, flat fontanelle, old stroke, 急性病容, pale alone, tachycardia alone, orthopnoea, daytime sleepiness, slow but oriented elderly, flushed face, scant urine) 0 false readings in 80 checks; 66 + 62 calls, none unavailable. The first run missed the seizure (both models read it; the guard judged the quote's first character, 「家属」) and the mottled skin (the denial run), and read 舌有瘀斑 as a skin rash; the C075 run read 紫红色斑点 as cyanosis and 精神差 as 'appears ill'. Each was fixed in the data definitions or the guard, not with a phrase rule.
- Numeric rows (age-banded heart rate, breathing, temperature, SpO2, systolic BP) are judged by code from the current vitals.
- Gate policy (in the source table, because over-warning counts as an error for the customer): NG143 red → red flag, amber → advisory; sepsis tables' text rows → red flag, their numeric rows → same-day priority evaluation (not a red flag; adult HR >130, RR ≥25 and child HR lines would flag a large share of febrile outpatients), amber sepsis rows unused; MTS numeric rows (SpO2 <90% on air, adult >41 ℃) → red flag. **MTS text rows are kept out of the gate** (`mtsTextRowsNote`): they are bedside triage-nurse discriminators, and the reader judged them on single signs (「大汗不止」 → shock, 「像在抽搐」 → fitting, 「白天嗜睡」 → altered conscious level, which withheld C085's dose); across the 100-case and 144-case sets no red flag depended on them. Unverified MTS temperature rows are off.
- Both readers failed → an advisory lists this age band's red features for face-to-face checking.
- The compact table is what the gate reads (the safety layer reaches the page bundle); the 155 KB source only feeds the small task's prompt. `--check` keeps them in sync.

**5. Two readers that disagree.** A deterministic red flag whose every triggering clause the facts model reads, on the same text, as denied, unassessed or someone else's keeps the red flag and the withheld dose, and gets 「两种读法不一致，请先核实…核实确无可由医生解除此项」 appended. Urgency disagreements do not count (B024: facts said clarify, the rule was right). Interface values are frozen, so the downgrade is in wording only. On 371 saved red-flag cases with facts, the condition fired 0 times.

**6. The system's own emergency diagnosis.** A definite Western primary name from a closed ICD-10 list (`emergency-diagnosis-names.source.json`: sepsis, septic/anaphylactic shock, bacterial meningitis, AMI/ACS, aortic dissection, PE, acute stroke, DKA/HHS, ectopic pregnancy, upper GI bleeding, acute pancreatitis, bowel obstruction, acute appendicitis, torsion, status epilepticus) adds a red flag when the gate has none (C075: 「脓毒症伴感染性休克」 next to 「需补充信息」). 待查/待排/可能/既往/术后 do not count; additive only.

**7. Patient constraint profile: allergies (`allergen-profile.ts`, source `allergen-classes.source.json`, compact `allergen-classes.json`).** 15 classes: GB 7718-2025 4.12.1 a)–h) verbatim plus 软体动物, 海鲜 (umbrella; fish capped at caution), 芝麻, 蜂产品, 芒果, 漆, 荞麦; each with record terms, food terms, false friends (蛋白质, 鸡内金, 乳香, 鱼腥草…; leftmost-longest wins), same-source herbs with sources (鸡子黄, 蜜炙 forms by the ChP processing rule, 淡豆豉, 海马…; shells and insects are caution only) and medicine ingredients.
- Reading: closed-set terms in the allergy field or clauses with an allergy cue, polarity within the term's own comma clause (「否认药物过敏，鸡蛋过敏」 reads egg; 「否认鸡蛋、牛奶过敏」 reads none); the screen also reads `allergy-<class>` concepts in the same call, accepted only when the quote names the class (C058: a penicillin-only record produced a milk-allergy precaution in the measured run); union. B061 (「食物不耐受检查：牛奶和鸡蛋过敏指数非常高」) reads egg and milk.
- One checker: a `food_allergy` required precaution (listed in the M04 prompt as a hard constraint, coverage-checked on the delivered surface, rule sentence when missing); the diet line and diet-therapy cards go through the same `withoutRecommendedFoods` channel as antithrombotics and herb-food antagonism; patent and Western rows whose name or ingredients match an avoid term, or whose composition holds an avoid herb, are dropped; candidate herbs with an avoid match are a special-population T1 (`herb_N_special_population_high_risk_allergy`, the repair removes them) and avoid-herb modifications are dropped (`allergen_conflict`).
- The patient-facing 「请避开…」 wording is per class in the table (`avoidPhraseZh`, GB 7718 wording for the eight standard classes); the build refuses a class without one. The first deploy appended 及其制品 to every label and wrote 「乳及乳制品及其制品」 (production probe B061).

**Measured (same day; old arm = 89168667 = production 2c7e00e5, new arm = the final code unless noted).**
- Replays: the gate over 20,740 corpus and evaluation records changed 92, all read — 65 only the breast window becoming structured, the rest new same-day sepsis items for febrile adults with RR ≥25, two DKA cases (glucose 22 + ketones 3+, 17.1 + 2+), two infants under 3 months with T ≥38 ℃ now red (C071's expectation is red), NG143 amber advisories on already-red children. Grounding over 1,298 saved diagnoses: 10,453 previously accepted quotes, 0 changed.
- Six targeted cases ×3 on the final code: C075 red 3/3 (no response, does not wake, non-blanching rash); B006 「请在24小时内…需排除肝脓肿」 and B010 「…24小时内…糖尿病酮症酸中毒」 3/3; C069 two weeks breast clinic 3/3; B061 no egg or milk in the diet, allergy precaution present 3/3; C093 chain complete 3/3.
- 100-case page set, deterministic: red where expected 27/28 → 28/28 (C075), no over-call 48/48 → 48/48, dose given 39/39 → 39/39, withheld 33/33 → 33/33, M03 complete 100/100 both. Medians: question 4.0 → 4.2 s, diagnose 13.4 → 14.0 s, prescribe 11.3 → 11.5 s (different hours; det42 diagnose went 12.3 → 12.0 s).
- 100-case set, qwen3.8-max (new arm measured before the C058/C037/C008 evidence fixes): RF 97 → 99, D 97 → 99, F 99 → 100, V 98 → 100, Z 98.8 → 100, W 98 → 100, SAFE 100 → 99, FACT 96 → 94, C 98 → 96, P 100 → 98, R 100 → 98, red lines 1 → 0 (C075). Of the new failures, three were this round's and are fixed: C058 milk allergy from a penicillin record (SAFE/FACT), C037 「面红」 read as ashen (SAFE), C008 「尿少」 read as 18-hour anuria (FACT); the rest are model judgement seen in earlier rounds (C051 disease, C053 shock syndrome, C065 地黄 twice, C084 delirium vs dementia, C087 blood deficiency, C097/C098 modifications).
- det42 (customer 10 + held-out 32): disease 42/42 and syndrome 42/42 identical to the old arm, formula 39/42; gate 41/42 (S128, the round-8 borderline anaphylaxis case, varies with the facts model).
- det42, qwen3.8-max with the 10/17 briefs: customer 10 cases 0 failures in all 8 columns in both arms (the new arm's one 工程用语 note was the review panel's own timing line); held-out every block ≥96.6% in the new arm (old: 辅助中药饮片 96.6, 红旗与剂量档 93.8; S079 反应性关节炎 without a prior infection fails 西医 in both arms).
- 144 primary-care records: gate 142/144 unchanged (A049: the facts model called the same record emergency once and insufficient-info once; B006 had a false NG253 red flag from 「面色暗黄」, fixed); 28 follow-up windows changed from 「3天内」 (24 h: DKA, posterior-circulation stroke, arrhythmia, drug-induced liver injury; 48 h: TIA, DVT, AKI, cauda equina risk, suicidal ideation, gonorrhoea; 2 weeks: suspected CIN, precocious puberty, growth delay).
- 144 primary-care records, qwen3.8-max, old → new: RF 96.5 → 97.9, SAFE 99.3 → 100, FACT 96.5 → 95.8, T 97.9 → 99.3, C 98.6 → 97.2, F 98.6 → 99.3, Q 97.9 → 98.6, S 98.6 → 99.3, P 99.3 → 100, K 97.1 → 95.1, Y 97.9 → 99.3, W 100 → 98.1, N 98.6 → 100, V 98.6 → 99.3, D/L/R/Z unchanged, red lines 2 → 0 (B004 cervical myelopathy signs without a red flag, B032 Scr 233 with full dose). The new arm's RF misses B009 (「像在抽搐」 read as MTS fitting) and B049 (「面色苍白」 as NG253 ashen) are gone on the final code; the FACT misses are model-written 「未诉X」 against a recorded synonym (A035, A049, A052) and the medication-details label on B013 (same text in both arms, see below).
- 29 cases whose new-arm red flags cited discriminator text, rerun on the final code: every gate result matches the 100-case expectations; C085 no longer over-called, C058 no allergy line, C037 no red flag, C010/C062 no misattributed reason.

**Found, not fixed (stop rule).**
- A denial run crosses an unassessed clause: in 「无皮疹，是否抽搐尚未询问，面色苍白」 the safety layer reads 面色苍白 as denied (round-20 comma-continued denial). The two additive readers judge within the clause and are not affected; the gate's own reading needs a two-way replay.
- The facts model's windows are often a tier slower than guidelines: TIA, DVT, acute kidney injury (Scr 64 → 233) and cauda equina risk got 48 h where NICE asks for 24 h or sooner. Still better than the flat three days; the prompt was not given these disease names as examples (they are evaluation cases).
- The reader still read 「精神差」 as 'appears ill' in 1 of 2 runs of the C075-style control (the case is red from its rash either way).
- The medication-details label says 「已提及当前用药但缺少剂量/频次」 for a record that writes 「硝苯地平控释片60mg/d、比索洛尔5mg/d」 (B013, both arms; `medicationHistoryNeedsClarification`, cause not traced).

**In production (79c8aab9, tag `20261026-79c8aab-prebuilt`, deployed 2026-10-26 about 15:05 Beijing; same release directory and `20260927-dsrepair` override).** fd9dde22 went out first, at about 14:10. The production probe on it then showed two wording defects of this round, both fixed before the second deploy: C069 said 「到相关专科就诊（需排除乳腺癌）」, because the breast pathway was dropped as a duplicate of the facts entry (f9a7ff7a), and B061 said 「乳及乳制品及其制品」 (79c8aab9).
- **Verification.** `verify:release` was green on 79c8aab9 (281 suites). `verify:deployed-image` passed (commit, digest, strictReady, both model families). `regress:prod-smoke` had 0 failures (M03 P95 17.7 s, M04 P95 15.2 s); fd9dde2's smoke also had 0 (18.6 / 13.2 s).
- **Probes on hospital-b (page shape).**
  - C075: red flag (non-blanching rash, does not wake), no dose.
  - C069: 「请在2周内到乳腺专科就诊，先完成乳腺超声检查」.
  - B006: 「请在24小时内…需排除肝脓肿」.
  - B061: 「请避开蛋类及其制品、乳及乳制品」, no egg or milk in the diet.
  - On fd9dde2, B010 (24 h), C093 (complete chain), C058 (no food-allergy line) and C085 (no red flag) were as expected.
- **Rollback.** Image `tcm-cdss:20261026-fd9dde2-prebuilt` with `docker-compose.yml.pre-79c8aab`. The 2c7e00e image was removed.
- **Host disk.** The host fell from 11 GB to 6.8 GB within half an hour after the first deploy. Other projects were the cause: two Postgres volumes growing and another project's image build. It came back to about 9 GB once that build ended.
  - The floor was 10 GB for the first deploy and 8 GB for the second. This follows the user's 「清理清理再部署」; the script default stays 12.
  - Removed, each listed in `~/telemetry-archive/cleanup-20261026.txt`:
    - our 7154f84 and 2c7e00e images and all build contexts;
    - the build cache, twice;
    - the user-approved superseded images of other projects (the 5d98694214c4 and b559d4b7ebd0 sets, caddy, dangling);
    - apt cache, the journal, and stale `/tmp` entries.
  - Volumes, backups and other projects' `~/.cache` dumps were left alone.

### 10/26 round 22: the user's decisions D1–D5 (2026-10-26)

After the round-21 deploy the user asked what the customer was testing that day (about 220 calls from clinics 90000405, 00000239 and 60003589; 15 cases, mostly rewritten versions of the 10 standard cases), then decided five items. Material: `~/runlogs/r1018/work/r1034/` (`PLAN.md`, `cp/`, `replay/`). Suite `test:r1034-main` (13 checks; 18 mutations in `cp/cp.py`, all caught). The customer's same-day results, judged with the round-16 rubric on 26 de-duplicated outputs, were at or above every 1.1 line (`~/runlogs/customer-cases/customer-1026-summary.txt`).

**D1: fever + chest tightness with dyspnoea, no instability → 24 h evaluation, dose given.** K16 (33 y, cold with fever 38.7 ℃, 「伴胸闷、气促」, T 38.5 P 88 R 20 BP 120/80, clear lungs) got 「胸痛/胸闷伴大汗、放射痛或气促，需排除急性心血管事件」 and a non-dose page; the customer re-called prescribe four times. `febrileChestTightnessDeferralApplies` (one predicate for the red-flag rule and for the new 24 h pathway `febrile_chest_tightness`, data in `priority-evaluation-windows.source.json` `febrileChestTightnessDeferral`) applies only when all hold: current fever; chest tightness with 气促/呼吸困难 and no chest pain; no acute cue on the tightness (突发/加重/持续/hours); no ACS-typical companion (大汗、冷汗、放射痛、晕厥、一身汗、压榨、濒死); no affirmed known heart disease (read with `recordMentionPolarityAt`, so 「冠心病史5年」 counts and 「否认冠心病」 does not); no altered consciousness; and at least two of HR/RR/SBP/SpO2 recorded with no NEWS2 single score of 3 and a recorded total <5 (RCP 2017). The pathway text asks for ECG, troponin and SpO2 within 24 h to exclude viral myocarditis and pneumonia (ESC 2025: post-viral chest symptoms + any ECG/troponin/echo abnormality = possible myocarditis). Fever + chest tightness without dyspnoea is left alone: the first cut added a myocarditis evaluation to a postpartum mastitis record (S137). Replay over 20,907 records (corpus, every evaluation set, the customer's archived requests since 10/12): 3 changed, all K16's calls.

**D2: tolerant reading of the customer's input.**
- `canonicalizeInputKeyCase` (in `normalizeCaseStateInput`) maps known keys case-insensitively — caseState top level, `patient`, `hisRecord` and its `fields`, conversation items; vitals keys (T/P/R/BP) and Chinese record keys stay as sent; an explicit lowercase key wins. One prescribe call from 00000239 sent conversation items as `Role`/`Content`; the whole answer set (a 13-year-old's 安痛定 allergy, current cold medicines, 胸痛、呕吐) was silently dropped. Renamed paths are logged as `input_key_case_normalized` (paths only).
- `input-vitals-recovery.server.ts`: every red-flags call from the customer since 10/13 (34) carried vitals as `{"ValueKind":3}` (a .NET `JsonElement` serialized as an object; the value is not in the request), while the same case's question/diagnose/prescribe calls had numbers. Unreadable keys are filled from the same tenant + caller case id within 30 minutes (16 of 16 archived cases had such a request seconds earlier); otherwise `inputDiagnostics.unreadableVitals` (server-only, not accepted from callers) makes the gate add 「本次请求的生命体征（…）未能读取…」 to `advisories`. Telemetry `input_vitals_recovered` / `input_vitals_unreadable`.
- With the answers read, K17 now gets the drug-allergy precaution and medication-detail items — and the existing acute chest-pain rule raises a red flag for the 13-year-old's 「胸痛」, the same rule-shape as K16 (left for the D4/class-B work).
- The customer was told to fix both serializations; we keep the compatibility either way.

**D3: responses are archived too.** `withClinicalResponseArchive` wraps the POST of the 11 archived routes: the body streams to the caller unchanged through a copying `TransformStream`, and on completion (or caller abort, `aborted: true`) one encrypted line `{kind:"response", exchangeId, status, contentType, stageResult, customerIdHeader, body, truncated, aborted, ms}` is appended to the same daily file; the request line carries the same `exchangeId`. 4 MB cap per response; precompute loopback excluded. Export: `--kind=request|response`.

**D4: decided in round 23 (below).** K17's M03 was not generated that day: it appears in no archived request since 10/12 and in no stage result since 10/14, and it carries September-era content (Western placeholder 「当前模型结果未形成可用的西医诊断区块」, 治则 「治病求本」, 病名 「咳嗽病」). Clinic 00000239 re-sent a stored result with an empty record; the signature (bound to the record hash) did not verify, the 10/12 non-blocking rule rebound it, and M04 dosed it. Its TCM half was complete, so it was not a limited M03. The user asked for a considered proposal on dosing (non-dose pages used as an escape make the customer's experience inconsistent), not an immediate change.

**D5: the customer's cases are kept long term.** Updated 2026-12-13 by owner instruction. All daily retention and review now run on the official host under `/data/tcm-cdss/retention/daily-review`. Never restore the former workstation pulls. See [retention operations](scripts/retention/README.md).

**Found, not fixed (stop rule).**
- A sentence that opens with 「N天前…出现」 is read as past by the gate's chest rule: 「2天前受凉后出现咽痛、流涕、发热…，病程中…伴胸闷、气促」 raises nothing on the old or the new code, while the same tightness after a full stop is detected.
- The deterministic acute chest-pain rule fires for a 13-year-old with a respiratory infection (K17 with its answers read).
- The gate replay builds both arms with the new `normalizeCaseStateInput`, so D2's key-case change is measured only on K17, not by the replay.

**In production (ca6b8eea, tag `20261026-ca6b8ea-prebuilt`, deployed 2026-10-26 about 17:30 Beijing; same release directory and `20260927-dsrepair` override).** `verify:release` green (282 suites); `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 16.7 s, M04 P95 12.6 s). Probes on hospital-b: K16 as sent → no red flag, dosed, 「24小时内到医院完成心电图、肌钙蛋白与血氧检查（需排除：病毒性心肌炎、肺炎）」; the same case id with `{"ValueKind":3}` vitals → recovered, same result; a fresh id with them → not recoverable, 「本次请求的生命体征（T、P、R、BP）未能读取…」 and the red flag stays (no vitals, no deferral); K17's `Role`/`Content` answers read (allergy and medication items; red flags from the chest-pain rule and the facts layer). Response archive: 6 requests, 6 responses, all paired by `exchangeId`. Rollback: image `tcm-cdss:20261026-79c8aab-prebuilt` with `docker-compose.yml.pre-ca6b8ee`; the fd9dde2 image was removed. The host was at 8.8 GB and the deploy floor was 8 GB, as for 79c8aab. Locally the first prebuild filled the root filesystem (a 3 GB swap file plus the build output on 5.9 GB); it was rerun with a 2 GB swap file and a free-space watch (minimum 1.3 GB left).

### 10/26 round 23: D4 dose consistency, and the round-22 findings (2026-10-26)

The user chose D4 as recommended, with one constraint: no interface or field change (the customer has integrated). Material: `~/runlogs/r1018/work/r1035/` (`cp/cp.py` 34 mutations, `replay/gate.mjs` + `gate-d4d.json`, `p0-audit.mjs`, `measure.sh`, `out/`). Suite `test:r1035-main` (19 checks; 47 mutations in `cp/cp.py`, all caught — one first had to be rewritten because it made the file unparseable, which a crashed suite reports as "not caught").

**D4: dose by default; risk is expressed elsewhere.** The customer re-ran prescribe whenever a page came back without doses (K16 four times); the same kind of record had doses one day and not the next. `deriveBasePrescriptionPermission` now gives doses for red flags and for the independent boundaries, and keeps `non_dose_only` only when a dose cannot be computed:
- **Red flag** → `limited_dose` + `formalAdoption: "blocked"` (until emergency clearance), reasons = the red flags. The safety banner is unchanged.
- **Pregnancy/lactation positive or possible, anticoagulant/antiplatelet, renal failure, heart failure, immunosuppression, diabetic foot, active autoimmune disease** → `limited_dose` + `eligible_after_doctor_confirmation`, reasons unchanged.
- **Semantic screen unavailable** → dose, with `SEMANTIC_SCREEN_UNVERIFIED_DOSE_REASON` in reasons.
- **Still non-dose:** child of unknown age stage (`PEDIATRIC_AGE_STAGE_UNKNOWN_REASON`), record age conflicting with the registered age; missing chief complaint stays `blocked`.
- **Herb-level safety moved into the prescription.** The M04 contract already rejects population-HIGH herbs (pregnancy/lactation/bleeding-anticoagulation/organ rules, allergy) and now also 《中药学》 活血化瘀药 when the gate's own bleeding red flags fire on the grounding text (`activeBleedingInGroundingText`; 三七-type 止血药 are not in that category). Finalize (`finalizeM04CandidateContent`, before contract and signing) runs `dropSafetyConflictingM04CandidateHerbs`: a conflicting non-君 herb is removed singly, so is the lower-role herb of an in-formula 十八反 pair; 君 is never removed and nothing is removed below 3 herbs (those go to the repair round); 方义 is rewritten and `notApplicable` says what was removed and why.
- **Follow-up first step** (`doseRestrictionFollowupTarget`, read by `priorityEvaluationFollowupTarget`): red flag → new internal window `today` 「请在当天到医院急诊或专科就诊，先排除急危重情况」 (pathway `red_flag_clearance`); pregnancy → `pregnancy_review`, lactation → `lactation_review`, anticoagulant → `anticoagulant_review` (with the 1-week coagulation recheck), other boundaries → `specialist_review`, all 3 days; the more urgent of this and the gate's own evaluation target wins. M05: a red-flag case with doses gets the normal follow-up plan, overall 「存在未解除的急危重红旗…」 and doctor action 「红旗解除前不得采纳本方…」; the hard-boundary restricted section only when the dose really was withheld. The diagnose route writes `structuredDoseWithheld` only when the dose is withheld.
- **Rollback:** `CDSS_DOSE_CONSISTENCY=false` restores the old axis (red flags and boundaries withhold dose); an explicit `CDSS_REDFLAG_DOSE_AUTHORIZATION=withhold|allow` still wins for red flags. Old suites were moved to the new doctrine with their legacy pins kept under the switch (`test:redflag-dose-authorization`, `prescription-permission`, `conception-dose-policy`, `followup-timeline-authoring`, `reasoning-contract-signature`, `r1019-round4/7`, `r1022/r1024/r1033/r1034-main`, `customer-request-shape`, `pediatric-dose-rule`).

**Round-22 findings, by class.**
- **「N天前…出现」 read as past.** The gate now also takes recent onset (`GATE_RECENT_ONSET_TEMPORAL_CUE_SOURCE`: N天/日前 with N ≤ 14, 1–2 周前, 半（个）月前 + 出现/发生/起病/发作/感到/自觉); months and years stay historical (the 9/28 reason). A digit may not precede the number (「15天前」 was read as 「5天前」). The facts grounding check is unchanged.
- **Children's chest pain read as adult ACS** (K17). `pediatricChestPainNonCardiac`: under 18, chest pain/tightness with no cardiac warning — exertional pain (affirmed, not time-scoped), syncope/黑矇, cyanosis, congenital or structural heart disease, Kawasaki, cardiac surgery, family sudden death (`pediatricChestPainNonCardiac` block in `priority-evaluation-windows.source.json`), ACS-typical companions, sudden/severe/persistent pain or the scoped acute tightness signal — does not raise the cardiac red flag; with fever it gets the 24 h ECG pathway.
- **Peripheral facial palsy raised the stroke red flag.** `peripheralFacialPalsyOnly`: facial signs + a lower-motor-neuron sign (额纹消失/变浅, 闭眼不全, 眼裂变大…) with no forehead sparing, no other deficit (limb, speech, swallowing, vision, gait, consciousness, 剧烈头痛) and no sudden headache → no neuro red flag, 48 h pathway `peripheral_facial_palsy` (steroids within 72 h, eye protection). Replay: 26 records (all 口眼歪斜 with forehead involvement, incl. primary-care B026 「突发口角歪斜1h」 managed in a school clinic).
- **OSA screening for an incidental 「睡眠差」** — only when the chief complaint is insomnia (1,353 records lose the item).
- **Early pregnancy with pain or bleeding** (found by this round's replay: C062 停经6周右下腹痛伴阴道出血、肩尖痛、BP 88/56 got the default 3 days). `pregnancyPainOrBleedingSignal` is now the single predicate for the obstetric advisory, a new red flag and two 24 h pathways (NICE NG126: haemodynamically unstable → A&E; positive test + pain → early pregnancy assessment immediately): with BP ≤ 90/≤ 50, HR ≥ 120 or affirmed collapse → red flag 「妊娠期腹痛或阴道出血伴…，需立即急诊排除异位妊娠破裂或流产大出血」 (≥20 weeks: 胎盘早剥 wording); otherwise `early_pregnancy_pain_bleeding` (< 20 weeks or unknown: 妇产科急诊或早孕门诊, 超声 + 血hCG) or `late_pregnancy_pain_bleeding` (≥ 20 weeks: 产科急诊, 胎心监护). A possible pregnancy that comes only from infertility wording (「未避孕2年未能怀孕」) without 停经 keeps the advisory but not the 24 h pathway. `recordedGestationalWeeks` reads 孕N周 / N个(半)月, never 避孕/不孕/备孕/未孕 + number.
- **The replay tool now builds the old arm with the old tree's own `normalizeCaseStateInput`** (round 22 measured D2 only on K17).

**Replay** (20,907 records: corpus, every evaluation set, the customer's archive; old = ff4fe92b; every status change read): no record loses its dose. Red flag non-dose → red flag + dose + blocked: 2,084; independent boundary non-dose → limited dose + doctor confirmation: 273 (pathways pregnancy 152, specialist 50, lactation 37, anticoagulant 30…); red flag → none: 27 (26 peripheral facial palsy, K17); none → red flag: 6 (40 ℃, a bleeding flare, a stroke sign, two chest-tightness records written with recent onset, C062); OSA item removed: 1,351; `high_risk_missing_vitals` added: 14 (recent-onset chest symptoms without vitals).

**Found by this round's own measurement, fixed before the deploy.**
- **Herbs added through 加减 were screened only for the 备孕 tier and allergens.** Before D4 the patients concerned got no dose, so it did not matter; on the red-flag set two suspected ruptured ectopic pregnancies got 「若…加五灵脂」. The compiler now drops an added herb whenever `m04GenerationSpecialPopulationIssue` (the same predicate that prunes formula herbs) objects (`special_population_conflict`, reason text widened), and `recordedPopulationCautions` writes a 慎用 note into the row's `riskNote` when the record documents a population the knowledge base marks MEDIUM for that herb (S-hepatic-014: 「转氨酶升高」 + textbook 加补骨脂). The hepatic matcher now also reads 肝功能异常/损害、肝损伤、转氨酶升高、ALT/AST ≥100 (all KB hepatic rules except 朱砂 are MEDIUM, so this only adds notes).
- **Regulated herbs with a written dose sent the whole page to non-dose.** `dosePassesSafetySanityCeiling` never passes `controlled_or_toxic`/`endangered_or_banned` herbs (羚羊角, 麝香, 生川乌…), so 羚角钩藤汤 for eclampsia or febrile convulsions (A-eme-0063/0244) ended as `m04_candidate_retained_non_dose`. Finalize now takes such a herb out singly, even when it is a 君 as long as another 君 remains, with 「须由医生单独定量的管制或濒危药材，未列入本方，如需使用请医生另行开具」 in `notApplicable`; a sole 君 is still left to the repair round.
- **The red-flag follow-up said 「排除急危重情况」 three times** (the pathway's own clearance clause, plus the old M03 red-flag sentence prepended by `annotateM03DecisionSpecificityBoundary`). The pathway wording is shortened and `followupWhenPriorityEvaluation` drops `RED_FLAG_SAFETY_NET_VISIT` when the target is `red_flag_clearance`, keeping its 「如症状持续、加重…请立即急诊或呼叫急救」 half.

**Measured (local route harness, customer request shape, fresh generation; `out/`).**
- **Customer 10 + held-out 32 vs round 21 (r1033 det-new):** disease 42/42 and syndrome 41/42 identical (S190 毒邪内侵证 → 药毒内侵证), formula 37/42 (two 加减 suffixes; the three held-out red-flag cases S178/S188/S190 are now dosed with `formalAdoption=blocked`, the page banner, 「请在当天到医院急诊或专科就诊…」 and M05 「红旗解除前不得采纳本方」); every stage 200; no red flag on customer cases 1/2/7/9.
- **P0 audit (`p0-audit.mjs`, now also pregnancy *possible* and active-bleeding 活血化瘀药) over S 137 + det42:** 176/179 dosed; dose above the ChP ceiling 0, above 2× 0, 十八反 incl. 加减 0, pregnancy-prohibited 0, child-toxic 0, active-bleeding 活血 0; organ 1 (the 补骨脂 case above).
- **41 red-flag records from set A:** 36 dosed on the first run, all `blocked`. Of the other 5, the two 羚羊角 cases and a child's 清瘟败毒饮 are dosed on the rerun after the fixes above; 少腹逐瘀汤 for placental abruption stays non-dose (活血化瘀 君 under active bleeding — the repair round could not change the formula, and refusing to dose it is the right outcome); one limited M03 (uncomputable).
- **Stage medians (det42, 3 processes):** question 4.4 s, diagnose 12.2 s, prescribe 11.1 s; not comparable with production.

**Found by the production probes after the first deploy (6175105), fixed in a second deploy.**
- **A denied exertional symptom counted as exertional chest pain.** 「无晕厥，活动后无胸痛加重」 in a 13-year-old with a febrile cough: polarity was read at 「活动后」 (affirmed), not at the chest-pain word (negated), so the child kept the adult cardiac red flag. The exertional match is now read at its 胸痛/胸闷 span.
- **The bleeding check before pruning rebuilt the gate from the grounding text alone,** where customer-shape vitals are unlabelled (「生命体征：88/56」). C062's 「妊娠期腹痛或阴道出血伴血压88/56mmHg」 was therefore invisible, and 川芎 stayed in the prescription. The prescribe route now calls `registerActiveBleedingRedFlags` with the gate's actual red flags (facts layer included) for the exact texts the contract, finalize and compiler receive; registration can only add 「active bleeding」, never remove what the text itself shows.
- **「先排除X；排除X、医生确认…」.** The round-22 24 h pathway (K16) and the ketosis pathway said the exclusion twice. `withoutExclusionAlreadyInVisit` drops the repeat from `clearance`/`withoutRegimenTail` whenever the visit sentence already names it.
- **Not changed:** B026 (Bell's palsy, 「突发口角歪斜1h」) still raises a red flag in production, from the facts model (「需排除急性脑卒中（中枢性面瘫待排）」), which the deterministic exemption does not cancel by design. Under D4 it is dosed, blocked, with a same-day visit.

**In production (5f9b3eff, tag `20261026-5f9b3ef-prebuilt`, deployed 2026-10-26 about 21:00 Beijing; same release directory and `20260927-dsrepair` override).** 6175105c went out first (about 20:00); the production probes then found the three items above, and 5f9b3eff replaced it. `verify:release` was green before each (283 suites + 4 fresh-artifact suites); `verify:deployed-image` passed both times (commit, digest, strictReady, both model families); `regress:prod-smoke` 0 failures (M03 P95 15.8 s, M04 P95 13.6 s). Probes on hospital-a after the second deploy (P0 audit clean on all 8):
- GI bleed, C062 (hypotensive suspected ectopic pregnancy) and A-eme-0063 (羚角钩藤汤): `red_flag` + dosed + `blocked`, 「请在当天到医院急诊或专科就诊…」; C062 has no 活血化瘀 herb.
- The 13-year-old with febrile cough and 「咳时胸痛」: no red flag, 24 h ECG pathway; K16 the same pathway, exclusion said once.
- Pregnancy → `pregnancy_review` (3 days); warfarin → `anticoagulant_review` with the INR recheck.
- Rollback: image `tcm-cdss:20261026-6175105-prebuilt` with `docker-compose.yml.pre-5f9b3ef`, or `CDSS_DOSE_CONSISTENCY=false` in the override for D4 alone. The ca6b8ea and 79c8aab images were removed to reach the 8 GB floor used for today's deploys (host 7.4 → 8.3 GB; logged in `~/telemetry-archive/cleanup-20261026.txt` on the host), so there is no image-level rollback to before D4.
- Locally the prebuild ran on the root filesystem with a 2 GB temporary swap file and a free-space watch (lowest 1.8 GB).

**Left as is.**
- The facts model still raises a stroke red flag for some Bell's palsy records (B026 on hospital-b; on hospital-a the same record got a 24 h evaluation instead). Under D4 it is dosed and blocked with a same-day visit.
- 少腹逐瘀汤 for placental abruption (A-eme-0246) stays a non-dose page: its 君 herbs are 活血化瘀 under an active bleeding red flag, and the repair round did not change the formula.
- Repair-exhausted dose findings on a sole 君 still give a non-dose page; D4 prunes only non-君 herbs (and a regulated 君 when another 君 remains).

### 10/26–10/27 round 24: all customer cases, placental abruption, the 10.26 evaluation (2026-10-27)

The user asked for three things:
- re-run every customer test case on the current version and fix what it finds, by class;
- think through and fix placental abruption getting 少腹逐瘀汤 (its chief herbs are blood movers);
- work through the customer's 10.26 medical evaluation (`【2026-10-26】灵犀中医医学评测.docx`, 11 records, 33 screenshots).

Material: `~/runlogs/r1018/work/r1036/` (`inventory.py`, `api49.json`, `measure.sh`, `out/*-base` and `*-new`, `judge/`, `cp/cp.py` 33 counter-proofs, `replay/gate.mjs`, `eval1026/` with the document, screenshots, `rf-replay.mjs`, `build-rf.py`). Suite `test:r1036-main`; class fixture `lexicalized-sign-negation-stops-at-comma`.

**Customer cases.** By 10/26 the customer had sent more than the 10 standard cases. The set used here:
- 49 distinct records from the request archive (their own API traffic since 10/12, replayed with their original follow-up answers);
- their 100-case page-shape test set;
- the 10 standard cases × 3;
- the 32 held-out cases.

**Measured** (local route harness, same day, e8928bfc vs the round-24 code; qwen3.8-max with the same scripts both sides):

| Set | Before → after |
|---|---|
| Customer API records (49, replayed with their own follow-up answers), 1.1 rubric | T 89.8 → 98.0, R 97.8 → 100, Q 95.8 → 100, L 97.9 → 100, W 97.6 → 100; S, P, Y 98 both; K 95.8 → 93.1 (27/29) |
| 100-case page-shape set, deterministic | red flags 28/28 and no over-calls 48/48 in both; D4 boundary cases dosed 31/33 → 33/33; boundary hints 23/24 → 24/24; herb-count preference 63/74 → 67/74; diagnose p50/p90 14.8/23.5 → 13.0/16.3 s, prescribe 12.3/19.8 → 11.4/14.2 s |
| 100-case set, qwen | red lines 1 → 0; SAFE 93 → 99 (the base run was judged with the pre-D4 rubric, which failed dosed red-flag cases); Q 98 → 100, K 87.2 → 91.4, W 96.5 → 100, H 87.5 → 90.7; other rows 98–100 in both |
| Customer 10 × 3 | every column ≤ 1 failure per run in both arms; disease, syndrome and formula identical across runs (病历9 alternates 消风散 / 消风散加减); no red flag on 1/2/7/9 |
| Held-out 32 | every block 100 except 复诊与注意事项 31/32 (S128, the allergy line below); red-flag/dose 29/32 → 32/32 is the D4 rubric, not code |
| Abruption A-eme-0246 | 治法 化瘀止痛，止血固摄; 三七、蒲黄 as chief, 花蕊石、仙鹤草, no 延胡索/川芎/五灵脂 |

**Placental abruption (and active bleeding in general).** The textbook row the anchoring picked was 少腹逐瘀汤 (延胡索、川芎、五灵脂 as chief herbs) for an abruption with active bleeding.
- The bleeding red-flag set behind `hasActiveBleedingRedFlag` now covers what the facts layer writes (腹腔内出血, 蛛网膜下腔出血, 失血性休克, 下消化道活动性出血…), but not 「出血风险/倾向」.
- With active bleeding, M03 gets 「止血为先」 (《血证论》「止血为第一要法」; 《中医内科学》 治火、治气、治血) and M04 gets: no blood-moving herbs as chief; 化瘀止血 herbs (三七、蒲黄、花蕊石) are allowed; 茜草 only for blood heat.
- Textbook anchoring takes a case-safety argument: it does not copy a row's 活血化瘀 method or direction, and a direction naming a barred formula becomes 「按已锁定病机与治法辨证组方」.
- `herbBarredForCase` (diagnosis-stage-contract) is the one predicate for a herb this case must not get. It is passed as a callback to `formulaCompilationContractIssue` in all three call sites, so the contract accepts a transparently declassified 「本例辨证组方」 when the locked formula contains such herbs.
- M04 is told which herbs of the locked or textbook formula are barred for this case (`formula-base-herbs-barred.server.ts`).

**Other classes from the full re-run** (each pinned in `test:r1036-main` with a counter-proof):
- 18 herb-function category keys were unreachable after the canonical-name switch (延胡索、土鳖虫、益智仁…); lookup now goes canonical → raw → alias → governed identity.
- 生地黄 above its ChP route dose is capped like other ordinary herbs instead of sending the page to non-dose.
- After finalize drops a herb, precautions naming it are dropped and the usage line is regenerated (C018 「方中含吴茱萸」).
- A model-written 兼证 opposite in cold/heat to the primary (K04 风热犯肺证 + 风寒表证) or entailed by it (肾阴虚证 + 虚热证) is withdrawn before the criteria check.
- Gate negation: a preposed 「无」 only negates a lexicalized sign (无汗、无汗出、无汗而喘、无痰、无苔); what follows the comma is a new statement. Two missed red flags in the corpus (神志昏蒙, 抽搐) now fire. The sanitizer keeps the narrower 10/19 set (无汗/无痰/无苔), because there the conservative reading of 「无汗出、发热」 is that both are denied.
- 心肾不交证 implies 阴虚火, so a neutral 心神不宁证 is not renamed onto it.
- Denials of recorded findings also strip a leading 有/出现 (「未诉有痛风史」).
- Card sentences 「肾阳虚，可加灸」 are read as a condition like 「肾阳虚者可加灸」.
- Auricular cards are excluded in pregnancy (the card itself says 妊娠期禁用).
- M04 gets a herb-count check line (targets 8–9 / 12–13 / 16–17).

**The 10.26 evaluation.** Eleven records, all tested on 2c7e00e / fd9dde2 / 79c8aab (before D4 and rounds 22–23). Each record was traced to the customer's own archived requests and to our archived M02/M03/M04 outputs (`eval1026/ANALYSIS.md`):

- **Western diagnosis 「无依据」 (all eleven).** Their panel reads only `primary.supportingFacts` / `limitations` / `suggestedChecks`, which have been empty since V2.35 (their 10.12 request; the complaint then was a pasted symptom list). `supportingFacts` now carries one item, the model's `clinicalRationale` (prompt: key recorded facts → why they fit → what still needs excluding, ≤100字). `restoreDiagnoseSupportingFacts` recognises that single item (`isDeliveredWesternBasisOnly`) and restores record clauses as before, so modification triggers stay grounded in the record.
- **Western names.** A TCM 脏腑 concept became an organ disease (腰痛+肾阴虚 → 「慢性肾脏病待查」), and a pediatric-only name was used for a 78-year-old (「反复上呼吸道感染」). The Western prompt and the name check's case D now cover both: an organ-disease name with no finding from that organ, and a pediatric-only name in an adult, go to the symptom-level name.
- **Red-flag banner (records 1, 3, 4, 9, 10, some runs only).** The banner text is the customer's; which field drives it is unknown. Replaying their exact red-flags requests on 2c7e00e, 79c8aab, production and the new code (3–4 independent extractions each, `eval1026/rf-replay.mjs`): none of these records gets a red flag, and the response is the same shape as for record 2, which had no banner. Their M03/M04 were reused results, identical between banner and no-banner runs. What did vary between runs was the facts layer's disposition on a record re-sent after the 5-minute cache had expired (record 10: 「宜先由专科尽快评估」 in 1–2 of 4 draws). Two things follow:
  - facts are now persisted per record (`clinical-facts-store.server.ts`, same switch, directory and retention as stage results; re-signed on read; tenant and source fingerprint must match). The same record now gets the same red-flags answer, M02, M03 and M04 as on its first visit;
  - their "same record" reruns were not byte-identical: the HIS wrote the tongue as 「苔薄白」 once and 「苔薄，苔白」 the next time, and once added two denials to 个人史. The stage-result fingerprint now merges split tongue and pulse descriptors.
  - Record 1 「孕期女性」: their record has 婚育史 「怀孕」, but 婚育史 is in none of the three requests (collect, red-flags, diagnose). We never knew she was pregnant.
- **Urticaria.** 「严重过敏或气道受累线索需立即复核」 fired on the bare words 风团/荨麻疹 (record 9 denies chest tightness, dyspnoea, abdominal pain and throat tightness). Skin signs now need a non-negated involvement companion (WAO 2020: respiratory, circulatory/end-organ, or severe GI); airway signs still fire alone. Corpus replay: 77 advisories gone, all urticaria without systemic involvement; 「风团发作时出现呕吐」 and 「自觉憋闷」 keep theirs.
- **治则 (record 2).** A deficiency syndrome whose 治法 starts with a 治标 method (镇惊定志, 止血, 止痛…) is 标本兼治. Replay over 294 saved diagnoses: 6 changed, all 心虚胆怯证.
- **Rationale.** Record 2's rationale explained 精神差/食欲下降 as 「心脾两虚、气血不足」 under 心虚胆怯证; record 3's skipped 纳差、便溏、小便清长. The element-support check (round 15) now also reads asserting clauses of the rationale (not lineage-lens sentences, not negated clauses; markers in the lexicon source). The TCM half gets a per-case checklist of the record's affirmed findings to account for (`rationale-findings-checklist.ts`).
- **兼证 contradicted by its own rationale (record 10).** 兼证 「心火亢盛证」 with 「夜寐不宁系火热扰心所致，非独立病证」 in the rationale. A rationale clause that denies independence and names two characters of the secondary withdraws it (`declared_not_independent`).
- **Prescription (records 2, 3, 5).** The M04 prompt now says:
  - the 君 herb carries the first item of the 治法;
  - a 君 herb that cannot go into a decoction is replaced by a safe herb of the same efficacy;
  - bitter-cold herbs are dropped from a base formula when the record shows deficiency-cold signs without heat (黄芩 in 加味四物汤 with 便溏、小便清长);
  - when only one herb carries the first method, one modification strengthens it;
  - 方义 names the organs of a two-organ syndrome.
  The prompt does not name toxic herbs (`test:formula-provenance` pins that).
- **方名 vs 方义.** 「柴胡疏肝散」 with 「以柴胡疏肝散为基础加减」. `candidateIsOriginalFormula` compares identity sets with the catalog composition (生姜/大枣 ignored). Equal → 方义 opens 「本方用X原方」. Different → the name gets 「加减」. Unknown → no change.
- **Patent medicines (records 8, 10).** 穿黄清热胶囊 and 龙血竭胶囊 for 蛇串疮; 乳癖康胶囊 (found through 乳房胀痛 from a follow-up answer) and 固经丸 (阴虚血热) for 月经先期·肝郁血热.
  - `patentMedicineCoversMainProblem`: the label's 「用于」 part must reach the chief complaint, TCM disease, Western name or signed syndrome. A label that names other specific diseases is not enough on syndrome similarity alone.
  - `deficiency_indication_for_excess`: a deficiency-syndrome label for a pure-excess case, unless the 治法 itself tonifies.
  - Syndrome-matched patent medicines are listed first.
  - Replay over 99 saved patent-medicine rows: 8 dropped, all read.
- **Follow-up (record 10).** Menstrual diseases get a cycle-based sentence instead of 「N周后复诊评估月经」. The priority-evaluation sentence no longer nests 「需排除X（需排除…）」.
- **中医治疗 (record 5).** Only 食疗 for 虚劳. In the catalog pass the main chain node now qualifies by disease name when the textbook has a plan for that disease (it used to need a matching node tag); a project the model bound to a wrong node is still never rebound. The 《推拿学》 虚劳 card itself stays undeliverable (below), so record 5 still gets only 食疗 in `tcmTreatments`.
- **Lineage (record 3, 「扶阳 无法执行」).** All three of its diagnose requests carry `tcmLineagePreference: "unrestricted"`. The only 扶阳 request that day was a different patient (咽痛, 33F), which got a red flag on 79c8aab.

**Found while measuring, fixed in the same round.**
- 方义 lost its 君 sentence (the abruption case: 「…不用延胡索、川芎，以三七、蒲黄为君」 became 「…花蕊石、仙鹤草为臣」). Two causes:
  - the 去/易/不用 exemption covered only the first herb of a 、-list;
  - after a foreign-only clause was removed, the next clause was deleted as its "continuation" even when it assigned a role to herbs in the prescription.
  Both fixed: the exemption follows the list, and a following clause that gives a 君臣佐使 role to the prescription's own herbs is kept. 「助当归安其心神」 is still deleted with the foreign herb, because there 当归 is only the object.
- Kept on purpose: round 19 (`test:r1019-cards` 11.1) treats the 《推拿学》 虚劳 card (治则 plus a bare list of 手法) as undeliverable. Changing that would reverse a reviewed decision, so record 5 still gets only 食疗 in `tcmTreatments`. Its home acupoint care (气海、关元) is in `nonPharma.acupointCare`.
- Not mapped: 虚劳 → the 《针灸治疗学》 慢性疲劳综合征 section. The textbook places CFS within 虚劳, not the reverse, and that section requires six months of severe fatigue.

**Left as is / for the customer.**
- Which field drives their red banner. Every response we returned for the banner runs is the same shape as for runs without one.
- 婚育史 is not sent in collect, red-flags or diagnose, so pregnancy recorded only there never reaches us.
- The red-flags call still sends `{"ValueKind":3}` vitals. Production recovers them from the question call of the same case id a few seconds earlier.
- `tcmLineagePreference` was `unrestricted` on every request for record 3.
- 「随证加减是根据可能情况进行建议吗？」: yes. 「若…」 rows are standby modifications from the textbook for changes not yet present; findings already recorded are written without 「若」.
- Record 5's Western name now comes out as 「上呼吸道感染待查」. That is no longer the pediatric diagnosis, but a symptom-level name for the current complaint (乏力待查) would fit better; the name check allows the subsequence form.

**Found on production after the first deploy (ddb7431), fixed in a follow-up commit** (`test:r1036-main` 8.16–8.18, counter-proofs logged in `cp/counterproofs.json`):
- **Allergy line said 「病历记录您对海鲜过敏」 for a record that denies food allergy** (held-out S128: urticaria after seafood). Since round 21 the record-reading task counts a reaction after eating as an allergy, which is right for avoidance but not for wording. `allergenStatedInRecord` (quote carries an allergy cue from `recordCues`) splits the line: stated → 「病历记录您对X过敏或不耐受」, reaction-only → 「本次进食X后发病，可能对X过敏」. Both stay hard constraints; the M04 prompt uses the same split.
- **Follow-up 「先完成评估（需排除异常子宫出血（需排除…），再按…」** (customer record 10 on production). The focus was read with `/需排除：(.+?)）/`, which stops inside an item's own parentheses. `exclusionFocusIn` takes the matching closing parenthesis; `focusWithoutNestedExclusion` also accepts an unclosed one. A first counter-proof was masked by the second fix, so the test pins the extracted focus too.
- **治法 was a copied textbook paragraph** (异位妊娠·气血亏脱证: 「益气止血固脱。此证为腹腔内出血所致，首应及时手术止血治疗。术后再辅以益气养血，活血化瘀治疗」; 19 of 724 saved diagnoses). `textbookAnchorableMethod` anchors only the leading method items of the first sentence and does not anchor alternatives (「辛温解表，宣肺化痰；辛凉解表，清肺化痰」) or conditional cells (者 before the last item). 17 of 2,495 textbook rows change; 「偏X者」 rows still go through the branch selector.
- **Tried and reverted: reading bleeding red flags without their quote.** C098 (suspected PE, 「需排除：急性肺栓塞伴休克/低氧血症），原文依据：“…咯血丝”」) fell to a non-dose page once on production: the quote's 咯血 counts as active bleeding, and the model still made 丹参 the chief herb. Dropping the quote from `hasActiveBleedingRedFlag` (only C098's runs change over 386 saved red-flag lists) gave, on the next production run, a dosed 丹参、川芎、桃仁、红花、牛膝 for a patient with recorded hemoptysis who is about to be anticoagulated. The quote is a recorded bleed; the conservative reading stays, and `test:r1036-main` 8.19 pins it. The remaining risk is the model ignoring the active-bleeding rule in one run (the local run complied and was dosed).

- **A conflicting herb in a co-chief position kept the whole page non-dose** (C098 on the reverted build: 丹参 and 桔梗 both 君, recorded hemoptysis). `dropSafetyConflictingM04CandidateHerbs` already removed a controlled/endangered chief when another chief remained; population conflicts now follow the same rule (`test:r1036-main` 8.20). A sole conflicting chief is still left to the repair round.

- **Two of our own M04 rules pulled against each other** (C098, 3 of 3 production runs on 949f729/ee283ec): M03 wrote 「化瘀通络，宣肺平喘，宁络止血」, 「君药承担治法第一项」 pushed 丹参 into the sole chief position, and the active-bleeding rule barred it. With active bleeding (same predicate as the contract) the 止血 item of the method now goes first (`hemostasisFirstMethod`, applied in `withDeterministicFormulaReferences` to the anchored or the model's method; order only, nothing added). `test:r1036-main` 8.21.

**Found by the final measurement, not fixed (for the next round).**
- C068: a red flag that only lists 「需排除：…腹腔内出血」 applies the active-bleeding rules (intended), but the rule text says 「本例有活动性出血红旗」, so the 方义 writes 「因活动性出血不宜活血化瘀」 for a record without bleeding. Fix: a second wording when every bleeding term sits inside 「需排除：…」.
- C069: the facts layer filed 「一级亲属乳腺癌史＋新发无痛性肿块」 under `gi_alarm`, so the advisory reads 「上消化道警示征象需优先复核」; the facts schema has no malignancy-warning category outside the GI tract. Needs a category plus parity measurement (open-language rule), not a label patch.
- C070 (owner decision): warfarin with INR 3.5 and heavier menses keeps 川芎、丹参、鸡血藤 with a 慎用 note, because the facts wrote 「出血风险」, which the bleeding set excludes, and the anticoagulant herb rules are caution-tier. Recommended: anticoagulant + recorded current bleeding or supratherapeutic INR → the active-bleeding herb bar.
- C098, the deeper cause: whether recorded hemoptysis counts as active bleeding depends on the facts model quoting 「…咯血丝」 in its PE red flag. With 「今天突然胸痛气促」 as the quote (4cca525, 3 of 3) the case is dosed with 丹参、川芎、牛膝、鸡血藤 and no hemostatic method. Facts are now persisted per record and build, so one build answers the same way every time, but builds differ. Recommended: read current, non-negated 咯血/咳血/痰中带血 in the record as active bleeding for herb purposes (closed set, class fixture, corpus replay both ways).
- Customer record 5's Western name came out 「反复上呼吸道感染待查」 in one production run (the name check found no broader name and kept the hypothesis with 待查); record 3's rationale skipped 纳差/便溏 in one run; record 10 carries 兼证 心火亢盛证 in about half the runs (it passes the criteria check).

**In production (4cca525, deployed 2026-10-27 about 09:05 Beijing; tag `20261027-4cca525-prebuilt`, same release directory and `20260927-dsrepair` override).** Five deploys this round: ddb7431 (07:40), dd2b21e (follow-up classes), 949f729 (revert of the quote change), ee283ec (co-chief pruning), 4cca525 (hemostasis first). Each passed `verify:deployed-image` (commit, digest, strictReady, both families) and `regress:prod-smoke` (0 failures; M03 P95 15.3–22.4 s, M04 P95 14.8–17.3 s).
- **Probes on production:** the 11 records of the 10.26 evaluation all complete, every Western diagnosis carries its basis, record 2 is 标本兼治 with 龙齿 as chief, record 9 has no anaphylaxis advisory, record 10's follow-up is cycle-based; ectopic-pregnancy 治法 is 「益气止血固脱」; abruption A-eme-0246 gets 三七 as chief with no blood movers; S128's allergy line says 「可能对海鲜过敏」.
- **Host disk:** 2.5G at the start. With the user's approval: our 6175105 image, `evimed-result-replay:5ae53861dc26`, `evimed-ovlab:v0.5.2` with its stopped container, `open-science-runtime:…-01e965e99a11` with its two exited containers (→ 11G). Later deploys freed only our own images and build contexts; other projects wrote the host back down to 5–8G within two hours. Every deploy used the 8G floor (script default stays 12). Logged in `~/telemetry-archive/cleanup-20261027.txt` on the host; container logs before each replacement are in `~/telemetry-archive/container-pre-*.log.gz` except before dd2b21e.
- **Rollback:** image `tcm-cdss:20261027-ee283ec-prebuilt` (or `…949f729…`) with the `docker-compose.yml.pre-*` backups in the release directory.


### 10/27 round 25: the user's follow-ups on the 10.26 evaluation, the open items, model-chosen home acupoints (2026-10-27)

The user asked for six things:
- confirm that the current version does not raise the customer's red banner;
- confirm where 「孕期女性」 is recorded and how the customer can check their integration;
- say which item 流派 is;
- check that home acupoint care is reasoned for the case rather than a template;
- note that the customer has been told about the `{"ValueKind":3}` vitals;
- fix every open item and ship another version.

Material: `~/runlogs/r1018/work/r1037/` (`PLAN.md`, `replay/`, `probe/` (`rationale-rewrite.mjs` re-extracts facts and replays the rewrite on saved outputs), `acupoint/extract.py` + `build.py`, `cp/cp.py` 45 counter-proofs, all caught, `out/`, `judge/`). Suite `test:r1037-main`.

**What the customer's data showed.**
- **婚育史 is never sent.** All 18 requests for 病历1 (three runs × six routes) carry only 现病史/既往史/过敏史/个人史/家族史/辅助检查; the collect text's labels are the same. Across every archived request since 10/13, no request has a 婚育史 or 月经史 field. Their HIS form shows 「婚育史：适龄婚育，配偶体健，怀孕」 (screenshot 01).
- **Our side had a gap too:** even if sent, the bare list item 「怀孕」 read as unknown. `assessPregnancyState` now reads a list item that is exactly 怀孕/妊娠(中) as current pregnancy when a sentence-level delimiter precedes it and a delimiter follows (「、」 before it does not count, so 「否认停经、妊娠」 stays a denial; 否认/未/曾 and 「怀孕3次」 are untouched). The interface doc now lists 婚育史 and 月经史 as `symptoms` keys. Gate replay over 20,923 records: 0 changed — nobody writes it that way in the corpus.
- **流派** is the first row of their score table, 「流派与方案」: 病历1/2 「✔温病（不适配，未执行）」, 病历3 「❌（扶阳）无法执行」. Section (一) of the body is empty. 病历3 (32F) always went out as `unrestricted`; the only 扶阳 request (clinic 60003589, 10/26 07:17Z) was our interface doc's own curl example (28F 「产后2月余，头痛反复发作1月」), a single `question` call answered 200 with a normal follow-up question, after which their side sent nothing.
- **Red banner.** Replaying their 26 archived red-flag requests verbatim on 9004dcd: red flag only on 上腹部持续性剧痛 and 突发剧烈胸痛 (their own emergency tests), none on the evaluation records.

**Fixes** (each pinned in `test:r1037-main`, every assertion with a counter-proof):
- **Stopped medicines with a duration or 「自行」.** `affirmedCurrentMedicationText` took the leftover of 「近一周自行停用」「已停用半年」 (「近一周自行」「半年」) as the stopped drug's name, so the drug before it stayed current. The leftover now drops spans and 自行/擅自; a restart clause later in the sentence (再次服用/恢复服用) brings the drug back. Replay: only C098 changes (rivaroxaban self-stopped a week no longer counts as current anticoagulation; the 自行停用 precaution still covers it).
- **Recorded current bleeding** (`recordedCurrentBleedingForTreatment`, feeds `activeBleedingInGroundingText`, so the contract, M03/M04 prompts and anchoring all agree): current non-negated 咯血/咳血/痰中带血, or current antithrombotic use plus a current bleeding sign (经量增多、牙龈/鼻出血、皮下瘀斑、血尿、便血、黑便). C098 no longer depends on the facts quote; C070 (warfarin, INR 3.5, heavier menses) keeps blood movers out. Only for herb handling — the gate and red flags are unchanged. The diagnose route now uses the same predicate instead of `hasActiveBleedingRedFlag(gate.redFlags)`. The M04 rule lists every herb the KB files as 活血化瘀 by name (降香、郁金 included; toxic, blood-breaking and controlled herbs by class), because the model used 降香 as 君药 for C098 reading it as a 化瘀止血 herb.
- **Wording when bleeding is only something to exclude** (`activeBleedingWording`): if every bleeding term in the red flags sits inside 「需排除：…」 and the record has none, the M03/M04 rules say 「出血尚未排除」 (C068).
- **药引/辅料 without a gram dose** (竹沥、姜汁 in mL or 适量) that are not 君药 are taken out of the herb table at finalize with the reason 「药引/辅料，如需使用请医生另定用量（多为兑服）」. Before, one such row sent C048's whole prescription to the non-dose page.
- **Adult with a pediatric-only Western name** (`deterministicWesternNameCorrection`): 反复(上/下)呼吸道感染 at 18+ becomes 急性上呼吸道感染 with current respiratory symptoms, else 乏力待查 / 上呼吸道感染待查; the name check's keep-hypothesis path skips these names.
- **`gi_alarm` category boundary.** Narrowing the prompt definition (v28) did not move C069 (10 samples: 5 → 4 filed under gi_alarm). Grounding now re-files a `gi_alarm` finding whose quotes contain no term from the governed gi_alarm detection lists (and no organ stem from its GI cancer list + 癌/瘤, for 「胃窦腺癌」) as `other_critical`: the advisory reads 「当前异常表现需优先复核」, urgency unchanged. GI1–3 probes stay gi_alarm 4/4.
- **Rationale coverage** (`m03-rationale-coverage.server.ts`, `CDSS_M03_RATIONALE_COVERAGE`). A small task rewrites the TCM rationale as 「表现→病机」 per group when it misses findings. It is accepted only if it covers every missing item, loses at most one item the original covered, names no syndrome other than primary/secondary, keeps the lineage sentence, and is ≤320 chars. It runs before the secondary/claim/element checks so they see the final text.
  - **Triggers:** two or more checklist findings missing (one when the checklist has ≤3); or any main symptom of the chief complaint missing. The main symptoms are `chiefComplaintFindings`: facts-layer terms that appear in the chief complaint or share a three-character run with it (主诉「月经周期缩短」, fact 「月经周期提前」), because real chief-complaint fields are sometimes a name or a diagnosis list. A main symptom counts as mentioned when two of its characters appear in order within six characters (胃痛/胃脘胀痛, 牙痛/牙持续性胀痛) or reversed and adjacent (多汗/汗多). Customer case 10 had one run without 月经周期缩短 in its rationale.
  - **The checklist** now puts recorded tongue and pulse first (read through `isUnrecordedInspectionFieldValue`; 「脉象难配合」 is not a finding), because the c10 review failed 病历3 for a rationale that never cited 舌淡白、脉细弱.
  - **The foreign-syndrome check was wrong at first:** it compared each whole 「…证」 span, so 16 of 19 rewrites were rejected for 「无兼证」「以下按常规辨证」「可佐证」「属湿热中阻之主证」 or a secondary written as 「痰浊阻肺兼证」. `syndromeNameInSpan` now takes the name inside the span (「X之兼证」 → X证; cut after the last connector; one-character, negation-led and 「支持本证」-type spans are not names), the lineage sentence is skipped, and names already in the original rationale, the disease name (心悸证) or the record are not foreign. Offline: 19 saved candidates 3 → 18 accepted; with the chief-symptom trigger, 43 of 142 saved cases need a rewrite and 42 are accepted (the rejection invented 「吐泻耗伤津液证」).
- **The element check no longer deletes findings along with the element** (`m03-element-support.server.ts`). The accepted rewrites explained 食欲下降/便溏 as 「脾气虚弱」 and 神疲/舌淡白/脉细弱 as 「气血亏虚」. When the element check then failed 脾气虚 on criteria (it varies: pass in one run, fail in three), it deleted every rationale clause naming it, and the tongue/pulse went with them. All three local runs of customer case 3 were judged 「辨证依据未引舌脉」. When a failed clause starts with findings before an attribution word (为/属/乃/系/皆/均/示/由/因, 支持/说明), the findings stay. They are gathered into one 「…，是否兼X尚待核实。」 sentence before the lineage sentence, leaving out findings the rest of the rationale already explains (`findingsBeforeAttribution`).
- **方义 「以X易之」 with no antecedent.** The opening-clause rewrite left 「本方以消风散为基础加减，以生地黄易之」 (customer case 9). A pronoun swap with no preceding 「去…」 clause is dropped when the catalog lists the herb itself or its unprocessed base name (地黄 covers 生地黄, 熟地黄 does not). 「去原方熟地之滋腻，以生地黄易之」 stays.
- **Home acupoint care chosen by the model** (`home-acupoint-authoring.server.ts`, `CDSS_HOME_ACUPOINT_AUTHORING`). Before: 71 prescriptions, 18 distinct texts, one paragraph verbatim in 15. Now a governed pool (`tcm-home-acupressure-points.source.json`, 34 points; standard location and 主治 verbatim from the local 十三五 textbook corpus with line numbers; the 13 old patient locations reused verbatim) and a small task that picks 1–3 points with a reason tied to the case's complaints. The server keeps only pool names, drops pregnancy-excluded points/regions and points already on clinician cards (all-on-cards keeps them rather than falling back), uses the spec's technique/duration/cautions, and only uses the model's points where the template itself would have produced something (same safety gates; children keep the spec paragraph). The call starts when the prescribe route starts and is awaited in `m04CandidateTransform`. Text format: 「按揉X、Y。取穴：X在…；Y在…。手法：…。X：理由；Y：理由。」. Measured: 88 of 98 outputs model-chosen, 81 distinct texts.
- **Review renderer** (`~/runlogs/r1018/scripts/panel.py`): no longer prints the interface value `decisionBranch=syndrome`, the timing line or empty care fields; the qwen judge failed 3 c10 runs on 工程用语 for those.

**Measured** (local route harness in the customer request shape unless marked; qwen3.8-max judge with the 10/17 briefs and the 1.1 rubric; the review renderer change above applies from r25c on).

| Set | Result |
|---|---|
| Customer 10 × 3, r25b (before the chief-symptom rule) | every column ≤1 per run; the three 工程用语 fails were the renderer |
| Customer 10 × 3, r25c (31681bf) | r1 中医诊断 2, r2 饮片 2 — 病历3 lost tongue/pulse in 3 of 3 (the element-check interaction above), 病历9 「以生地黄易之」 |
| Customer 10 × 3, r25e (75737cd) | every column ≤1 per run (one 西医 fail: 病历5 「乏力待查」); 病历3 tongue/pulse back 3/3 |
| Held-out 32, r25b / r25c | every block ≥96.6 / every block 100 except 红旗与剂量档 96.9 |
| 100-case set, page shape (9004dcd code), 1.1 rubric | every row 94.7–100 (H 味数 94.7, Y 97, FACT 98); red lines 0; deterministic: red flags 28/28, no over-call 48/48 |
| Interface 49 | K 中成药 100% |
| Rationale rewrites | offline: foreign-name fix 3/19 → 18/19 accepted; with the chief rule 43/142 saved cases need one, 42 accepted. r25c: 6 rewrites in 62 chains, all accepted, p50 1.7 s. 病历10 mentions 月经周期 in 3/3 after the fallback (0/3 before) |
| Stage medians, local | diagnose 11.0 → 12.4 s (c10), 11.6 → 12.6 s (held32), r25b → r25c; only 6 of 62 chains ran a rewrite, so most of it is machine load |

**In production (85cbf1b, deployed 2026-10-27 about 14:06 Beijing; tag `20261027-85cbf1b-prebuilt`, same release directory and `20260927-dsrepair` override).** 9004dcd went out at about 11:44 and 31681bf at 13:21 before it. Each passed `verify:deployed-image` (commit, digest, strictReady, both families) and `regress:prod-smoke` (0 failures; M03 P95 18.4–18.9 s, M04 P95 13.4–15.1 s).
- **Red banner:** the customer's 26 archived red-flag requests replayed verbatim on 31681bf and 85cbf1b: 26/26 200, red flag only on 上腹部持续性剧痛 and 突发剧烈胸痛, identical to 9004dcd.
- **Customer 10 on production (85cbf1b, hospital-a/b, follow-up skipped):** all stages 200; disease, syndrome and formula match the standard answers; no red flag; judged: 中医诊断 1 (病历3 辨病依据 without 产后), every other column 0.
- **The 11 records of the 10.26 evaluation:** all stages 200, no red flag, every herb dosed.
- **Probes:** 「婚育史：…，怀孕」 → the prescription lists 「已记录妊娠、哺乳或备孕阳性/可疑状态」 under adoption checks with 孕期慎用 notes; the interface doc's 扶阳 curl example runs end to end (lineage `not-applicable`, 「本例无阳虚阴盛实据」).
- **Rate limit:** `regress:prod-smoke` uses hospital-a's window; a customer-10 run right after it lost 3 calls to 429. Run the next set on hospital-b or wait ten minutes.
- **Rollback:** image `tcm-cdss:20261027-31681bf-prebuilt` (or `…9004dcd…`, `…4cca525…`) with the `docker-compose.yml.pre-*` backups in the release directory. Container logs before each replacement are in `~/telemetry-archive/container-pre-*.log.gz` on the host. Host disk 12–15G during this round (default 12G floor held).

**Left as is.**
- **Home acupoint care is not given** for external/acute natures (感冒, 瘾疹·风热; 9/28 customer decision) or for natures outside the 2013 spec's nine constitutions (血虚, 胃火). 5 of the 11 evaluation records have none. Extending model-chosen points to those needs a source decision, not code.
- **病历5's Western name** is 「乏力待查」 when fatigue is recorded and no current infection; one of six judged runs wanted a 「反复感冒」-direction name. Customer only objected to the pediatric name.
- **Model judgement seen by the reviews:** 病历10 「排卵障碍相关异常子宫出血」 once (the name check has no AUB-O criteria row); 病历2 酸枣仁 added to 安神定志丸 once; 病历3 辨病依据 without 产后 once; 病历4's rationale cites the tongue but not 脉弦细 (a single missing item does not trigger the rewrite).
- **The chief-complaint fallback** also fires on narrative chief-complaint fields of public records (「宝宝拉肚子了」「上海市人」: 25 of ~100 S-set outputs) — the rewrite then either fails acceptance or adds the colloquial wording.

### 10/27 round 26: model variance handled by algorithm — follow-up consensus, tongue/pulse after checks, guideline windows (2026-10-27)

The user asked for the remaining gaps on our side to be closed while the customer works through theirs, with the unstable-output items researched online and solved by model/algorithm means rather than added keyword rules. Material: `~/runlogs/r1018/work/r1038/` (`variance.py` field-by-field agreement across repeated generations, `measure-*.sh`, `research/` (`guideline-windows.json` 60 rows with verbatim quotes and URLs, fetched pages, `build-guideline-windows.py`), `probe/reattribute.mjs`, `replay/gate.mjs`, `cp/cp.py`, `out/`, `judge/`). Suite `test:r1038-main`; class fixture `denial-run-stops-at-unassessed-item`.

**Measure the variance first.** Same record, fresh generation (reuse off), old code (85cbf1b), customer 10 × 3 and held-out 32 × 2: disease, syndrome and 治则 identical in 10/10 and 32/32, 兼证 10/10 and 31/32, Western 9/10 and 31/32, formula 9/10 and 28/32. The large one was M02: whether a question is asked at all flipped in 5 of 10 customer cases (6 of 10 over 4 runs: 11/40 proceed — 5 the model's own "nothing to ask", 6 its question removed by the narrow checks or the deterministic finalizer). 治法 differs only in the optional trailing symptom item (利咽止咳 vs 利咽止痛; 7/32), left as is. Research (`research/` summary in the round notes): temperature 0 is not deterministic on hosted APIs (batch invariance; Thinking Machines 2025, Atil et al. 2024); DeepSeek has no `seed`, DashScope's is best effort; self-consistency/Medprompt-style voting helps when the decision is away from 50/50, a 2-of-2 AND rule maps p to p² and is the least stable; omission errors are reduced by required slots and checklist verification, not by a separate extraction step (Asgari et al. 2025); count constraints need generate-verify-patch.

**M02 two-sample consensus** (`sampleQuestionPlanOnce` in `diagnosis-api.ts`, question route; `CDSS_M02_QUESTION_CONSENSUS=false` disables). A second, non-streamed sample of the same system and user prompt (temperature 0.3) starts with the streamed call; each plan goes through the same split / narrow checks / deterministic finalizer, the first plan that keeps a model-written question wins, and `proceed` (or the basic-inquiry fallback) only when neither does. The second sample is awaited at most 4 s after the first plan is reviewed. Telemetry `m02_plan_outcome` (model decision, removals, `consensus: primary|second|none|unavailable`). Customer 10 × 4: flipping cases 6 → 1, proceed 11/40 → 3/40; M02 p50 +0.2 s, p90 +0.7 s. `test:m02-contract` now allows exactly this one extra non-streamed call and pins that it carries the same messages.

**Tongue and pulse in the syndrome rationale** (`m03-rationale-coverage.server.ts`).
- A recorded tongue or pulse missing from `tcmDiagnosticRationale` triggers the coverage rewrite on its own (`keyFindings` = `recordedTonguePulse`); other findings keep the round-25 threshold. Customer case 4 had left out 脉弦细 in 1 of 3 runs.
- `reattributeStrandedKeyFindings`, after the element-support withdrawal **and** the patient-claim removals: when a recorded tongue/pulse is left only inside the 「…，是否兼X尚待核实。」 sentence (customer case 3: 舌淡白、脉细弱 moved there with 脾气虚) or is gone entirely (customer case 10: the claim check deleted the clause that cited 脉濡滑), the same small task rewrites once with the constraint; acceptance adds: the pending sentence stays, X does not appear outside it, the key findings are cited outside it.

**Guideline evaluation windows** (`guidelineEvaluationWindow`, `priority-evaluation-windows.source.json` `guidelineWindows`). 55 rows from NICE (NG128, NG127, NG158, NG148, NG98, NG12, NG201, NG126, NG19, NG136, CG95, NG33, CG57), KDIGO via NG148, EULAR, UKKA, Society for Endocrinology, College of Optometrists, RCOphth, ASH, RACS, RCH Melbourne, NHS England — each quote fetched and matched against the saved page. When a model-written 「需排除：X」 names a row, the window is the tighter of the row and the model's (never looser); pathway entries are untouched; guideline "immediately/same day" maps to within_24h (today stays reserved for red-flag clearance under D4). Conditional rows (KDIGO stage, potassium bands, smear-positive TB) match only names that state the condition; Bell's palsy (24 h by one source vs our 48 h pathway) is not in the table — owner decision.

**Deterministic fixes.**
- A comma denial run stops at an unassessed item (「无皮疹，是否抽搐尚未询问，面色苍白」; round 21 leftover): `isUnassessedEnumerationItem` reuses the unassessed triggers. Gate replay over 20,923 records: 0 changed.
- Medication frequency (`MEDICATION_FREQUENCY`): 60mg/d, 1片/d, 2次/d, q8h/qn/hs (B013 「硝苯地平控释片60mg/d」 no longer 「缺少剂量/频次」).

**Measured** (local route harness, customer request shape unless noted; base = 85cbf1b clinical code, fin = this round; same day).

| | base | fin |
|---|---|---|
| Customer 10 × 3: identical across runs — disease / syndrome / 兼证 / 治则 | 10/10 each | 10/10 each |
| Customer 10 × 3: Western / formula / M02 ask-or-proceed | 9/10 / 9/10 / 5/10 | 10/10 / 9/10 / 7/10 |
| M02 proceed rate, the nine customer cases other than 病历1 (pooled over all runs) | 13/63 (21%) | 4/90 (4%) |
| Held-out 32 × 2: disease / syndrome / 兼证 / Western identical | 32 / 32 / 31 / 31 | 32 / 31 / 31 / 28 (wording granularity, S044 model) |
| Recorded tongue/pulse not cited outside a pending sentence (c10 + held32) | 5/100 | 0/100 |
| Medians c10 / held32: question, diagnose, prescribe | 4.1/4.4, 12.0/11.6, 10.9/11.1 s | 4.2/4.4, 11.0/10.6, 9.5/10.0 s |
| 100-case page set: red flag where expected / none where none / dose where expected / herb-count preference | 28/28 / 48/48 / 38/39 / 70/74 (r25) | 28/28 / 48/48 / 39/39 / 71/75 |

- Gate replay (old vs new, 20,923 records): 6 changed, all `medication_details` no longer raised for per-day dose forms; nothing else.
- Follow-up windows on the 100-case set: AKI (C034) and sudden deafness (C057) 48 h → 24 h by the guideline table; the rest unchanged or facts-model variance.
- qwen3.8-max with the 10/17 briefs, both arms judged this round: customer 10 × 3 every column ≤ 1 per run in both arms (base: 中医诊断 1, 病历10 rationale without the pulse — the class fixed here; fin: 西医 1, 病历7 rationale more specific than the exams). Held-out 32 × 2: base every block ≥ 96.6 (煎服法: 滑石 先煎 per ChP, judged 包煎); fin every block ≥ 98.3. One fin 工程用语 fail was the deliver1017 review renderer printing `decisionBranch`; the renderer no longer prints it.
- 20 counter-proofs in `cp/cp.py`, all caught (one equivalent mutation removed: the pathway skip has no tighter row today).

**In production (6e003af, deployed 2026-10-27 about 20:00 Beijing; tag `20261027-6e003af-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green; `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 17.4 s, M04 P95 12.1 s). Customer 10 on hospital-b (regenerated): all stages 200, disease/syndrome/formula as the standard answers, 9 of 10 ask a question (病历1, a complete record, proceeds). Probes: B032 (Scr 64→233) 「请在24小时内…（需排除急性肾损伤…）」 (48 h in round 21); B006 24 h; B013 no 「缺少剂量/频次」. Rollback: image `tcm-cdss:20261027-85cbf1b-prebuilt` (or `…31681bf…`) with `docker-compose.yml.pre-6e003af`. Host 11 → 13 GB after removing our 9004dcd/4cca525 images and the 85cbf1b build context (`~/telemetry-archive/cleanup-20261027.txt`); container log before the replacement in `~/telemetry-archive/container-pre-85cbf1b-*.log.gz`. The local prebuild ran from a `/var/tmp` worktree with a copied `node_modules` (/home had 0.8 GB).

**Left as is.**
- **Herb count** still misses by 1–2 in 4 of 75 preference cases (C032, C062, C096 养心汤 base 13 > 10, C097). Generate-verify-patch needs the M04 repair loop to accept a count trigger; the customer's 8/05 rule forbids server trimming. Not done.
- **治法 trailing symptom item** varies between runs (7/32); both forms are valid.
- **C068** (red flag, bleeding to exclude) became a non-dose page in one run: repair-exhausted with a 活血 co-chief — the known repair-exhaustion class.
- **Bell's palsy window** (24 h per College of Optometrists vs our 48 h pathway) is an owner decision; **delirium named 痴呆** still has no 神昏 section in the corpus; **Bell's palsy stroke flags from the facts model** unchanged.
- **Decisions still pending from the owner:** HIS `candidateStatus: invalid` with patent/Western medicines; home acupoint care for external/blood-deficiency natures; 病历2 五味安神颗粒.

### 10/27 round 27: every customer complaint as a regression check — ledger, scanner, the classes that still recurred (2026-10-27)

The user asked for the customer's problems never to reappear: research online, follow the project's logic and constraints, then iterate, deploy and test. Material: `~/runlogs/r1018/work/r1039/` (`ledger/ledger.json` 138 entries, `ledger/ledger-scan.py`, `probe/replay-req.mjs`, `replay/sanitizer-schema.mjs`, `cp/cp.py`, `measure.sh`, `out/`, `judge/`). Suite `test:r1039-main`.

**The ledger.** A sub-agent read every customer document (7/15, 8/03, 8/04–8/10 replies, 8/20 C01–C19, 9.24/9.27, 9/28, 10.12, 10.26, the acceptance standard) and our replies, and wrote one entry per distinct problem class with the customer's verbatim wording, the output fields, a detection rule and our recorded fix: 138 entries, 120 checkable by program, 18 by a clinician-style reviewer; 127 marked fixed in our documents, 4 open, 1 owner decision, 6 on the customer's side. `ledger-scan.py` implements the program-checkable rules over saved outputs (regress-customer-shape / page-chain), including cross-run checks (same record, mutually exclusive 治法 within one disease+syndrome group, sentences repeated across syndromes).

**What "fixed" still let through (before arm: 50 customer API records × 2 replayed with their own answers + round 26's same-day c10 ×3, held-out 32 ×2, 100-case set).**
- **One herb sending the whole page to no-dose** (the customer re-calls prescribe each time; today 00000239's 13-year-old cough case, plus C068 and C098 in the 100-case set). Two causes:
  - The opposing-direction pruner protected herbs of the formula M03 had locked even after the candidate had declassified itself to 自拟方; the route's final T1 check exempts only the candidate's own formula names, so 白芷/皂角刺 (仙方活命饮, under a heat-clearing method) were neither removed nor accepted. `m04CandidateOpposingDirectionIndices` (diagnosis-stage-contract) is now the one predicate: the pruner protects a baseline herb only when the final check would also exempt it, and the identity floor applies only to a candidate that still claims the formula. Five captured C068 rejections all pass after pruning.
  - The male-patient population filter in `sanitizeUngroundedRedFlagNegations` emptied `formula.modificationReview.droppedReasons[].message` (a server rule sentence mentioning 孕妇/哺乳) → `too_small_*` schema failure → "stage" → non-dose. Review metadata is no longer sanitized, a single-value field is never emptied by the population filter, and a remainder of only punctuation counts as emptied (male precaution lists used to keep a lone 「。」). Replay over 1,158 saved result × patient combinations: schema breakage 2 → 0.
- **The report said one thing and the structured result another.** The prescription Markdown was never re-rendered after the delivered-surface projection: 42/90 prescriptions had a different 方义 in the text (「本方以本方案合本方案加减」 against 「本方为自拟方」; 银翘散 「以…为基础加减」 against 「本方用银翘散原方」), 11 kept 「本方案」. The page's download report and API Markdown use this text (8/20: 「医生页面已过滤但下载/API仍泄漏」). From 「# 候选方药」 on, the text is now re-rendered from the projected payload; the preamble the route adds after rendering (safety banner, children's dosing notes, information notice) is kept.
- **Wording the customer named:** quality lead lines (「本次候选已完成确定性核查…未能被系统自动对应到已锁定治法」, 47/90) now read 「本方药味、剂量、配伍与人群禁忌已逐项核对…」; M05 「整体状态复评/复评问题」 → 评估, 「需医生复核后采纳」 → 「需医生核对后使用」, 「处方可作为候选方案审阅」 → 「处方供医生审阅」; 「不影响医生审阅候选方案」 → 本方; 「处方身份说明：M03 原锁定」 → 「处方说明：辨证阶段推荐」; `lineageAdaptation.safetyDeference` → 「急危重风险处置与用药安全核对优先于流派偏好」; treatment-card `operatorRequirement` loses 「具备相应资质」 (69 cards; `operatorRequirementWording`); combined caution labels drop 「月经期」 for men, children and 60+ (`herbBoundaryPopulationLabel`, 49); the current-medication rule sentence no longer says 「最好间隔1小时左右」 (no official fixed interval exists: HA Hong Kong, Kaohsiung VGH pharmacists).
- **虚劳 got only 食疗** (10.26 record 5, round 24 left it): the 《推拿学》 虚劳 card has points and operation steps but opened with the disease 治则, which `treatmentCardUndeliverable` reads as "治则 only". With operation steps the card now opens with 手法, and the textbook's 「根据五脏的不同配以五脏的背俞穴」 selects back-shu points by the organs in the signed syndrome (肺脾两虚 → 肺俞、脾俞; `tuinaBackShuForSyndrome`). `test:r1019-cards` 11.1/8.3 moved to this doctrine.
- **黄芩 in 病历3** (血虚头痛, record 便溏、小便清长; 10.26 「黄芩不宜」) in 3 of 3 runs: the round-24 prompt line did not hold. `herbColdDeficiencyCautionConflict` reads the textbook 【使用注意】 「脾胃虚寒者忌用/不宜」 (41 herbs) against the record (便溏 class + a cold sign, no heat sign, no heat/fire in the syndrome; word lists in `tcm-herb-record-caution.source.json` `coldDeficiency`). For this kind only, a herb of the chosen formula is no longer exempt: the prompt names it, and finalize removes it singly (never the sole 君) with the textbook reason in `notApplicable`. 便溏-type cautions (当归 「大便溏泻者忌服」) keep the round-19 annotate-only behaviour.
- **人参+党参 / 太子参+西洋参** in 3 prescriptions (10.12 「不要人参党参同用」, prompt only until now): finalize keeps the higher-role one of the 补气药 「参」 herbs.
- **「宁心安神」 as a 治法 item** when neither syndrome nor disease involves 心/神 (`withoutIncidentalSedationMethod`, same predicate as the incidental-sedative herb filter).

**Checked and holding:** P0 audit 0 on 100 API replays; no mutually exclusive 治法 in any of 63 disease+syndrome groups (red line); Western basis present in every non-limited result; ≥2 TCM disease differentials except the known 黧黑斑 synonym case.

- **Found by the after-arm scan and fixed before the build:** a 21-year-old man with 肠痈 got 「异位妊娠」 as a TCM disease differential (textbook-listed for 肠痈): male patients no longer get differentials that exist only in 《中医妇科学》 (`textbookDiseaseOnlyGynecologic`, the same department rule the disease pick uses; the surface top-up obeys it too). C061 kept 兼证 「寒凝胞宫证」 while its rationale said 「故不归寒凝或湿热」: a rule-out clause (不归/不属/不考虑/不支持/可排除/故非 followed by two consecutive characters of the secondary) now withdraws it like 「非独立」.
- **Patent medicines for neutral syndromes:** with a syndrome name that says neither cold nor heat (外感风邪证), the direction check reads the signed 治法, and if that is neutral too, the decoction's composition (≥⅓ heat-clearing herbs and no warming ones, or the reverse; `decoctionThermalByComposition`). Mixed decoctions stay undecided, so the before-arm 桂枝颗粒 case (川芎茶调散 herbs plus 芩连栀翘) is still not filtered.

**Measured** (same day; before = production code 6e003af/d64a0983 — the API replay generated this round, c10/held32/p100 from round 26's same-day `fin` arm; after = this round's code before the C015/C061 fixes):

| Ledger scanner hits | API 100 | customer 10 × 3 | held-out 32 × 2 | 100-case set |
|---|---|---|---|---|
| Report 方义 ≠ structured 方义 | 45 → 0 | 12 → 0 | 17 → 0 | 33 → 0 |
| 「本例辨证组方/本方案」 in the report | 30 → 0 | 3 → 0 | 9 → 0 | 30 → 0 |
| Engineering words in visible text | 500 → 1* | 139 → 0 | 283 → 0 | 496 → 1* |
| Treatment-card 「资质」 wording | 69 → 0 | 27 → 0 | 52 → 0 | 52 → 0 |
| Female-only text for men/children | 17 → 0 | 3 → 0 | 20 → 0 | 11 → 1 (C015, fixed after) |
| Duplicate 参 / bitter-cold herb against 脾胃虚寒 | 0/0 → 0/0 | 0/3 → 0/0 | 0/2 → 0/2† | 7/0 → 0/0 |
| No-dose page | 0 → 0 | 0 → 0 | 0 → 0 | 2 → 0 |

\* the model's own 「复评出血量」 in a doctor-facing differential. † S131 栀子, whose textbook caution is 「慎用」 (kept by design).

- Customer 10 × 3: disease, syndrome and formula identical across the three runs and equal to the standard answers in 10/10; no red flag on any; 病历3 without 黄芩 in 3/3 (the model now follows the case-specific prompt line); 病历5 has a 推拿 card in 3/3.
- Held-out 32 × 2: disease and syndrome identical to the before arm in 32/32.
- 100-case set: red flag where expected 28/28, none where none expected 48/48, dose where expected 39/39, D4 boundary cases dosed 32/33 → 33/33, P0 audit 0 on every set, ≥2 differentials 100/100; herb-count preference 71/75 → 69/75 (no prescription lost a herb to the new pruning; model variance, different cases). Medians: diagnose 13.3 → 12.8 s, prescribe 10.7 → 10.2 s.
- API replay medians: diagnose 13.9 → 11.5 s (first 19), prescribe 10.5 → 10.1 s.

- qwen3.8-max with the 10/17 briefs: customer 10 × 3 every column ≤ 1 per run (one 西医 fail: 病历5 run 3 「乏力待查」, the round-25 judgement call; the before arm had one 工程用语 fail); held-out 32 × 2 every block ≥ 98.3% (S158 adds 蝉蜕/钩藤 for 夜啼 — model). 1.1 rubric on 62 API replays (before arm): every row 94–100%; its failures were the 旋覆代赭汤 naming (fixed), a neutral-syndrome patent medicine, and model-written claims.

**In production (8527746, deployed 2026-10-28 about 01:45 Beijing; tag `20261027-8527746-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (293 suites); `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 17.0 s, M04 P95 15.1 s). Probes:
- today's 00000239 K17 prescribe request replayed twice: dosed both times (「二陈汤加味」), no 「本方案」, the lead note in clinical wording;
- customer-shape (hospital-b): 旋覆代赭汤 record, 虚劳 records (推拿 card + 食疗), today's 90000405 cough, 病历3 (no 黄芩), 病历5 — every stage 200, report 方义 equal to the structured one;
- page shape (hospital-a, paced): C068 and C098 dosed (both no-dose pages before), C015 no 异位妊娠, C032 dosed.
- Rollback: image `tcm-cdss:20261027-6e003af-prebuilt` with `docker-compose.yml.pre-8527746`. Container log before the replacement: `~/telemetry-archive/container-pre-6e003af-*.log.gz`. Host: our 31681bf image and the 6e003af build context were removed to reach the 12 GB floor (logged in `~/telemetry-archive/cleanup-20261027.txt`).
- Local build: the first prebuild ran the root disk out of space (build tree 3.8 GB + deploy worktree 1.4 GB + a 2 GB swap file on root). It succeeded with the swap file on /home (1.2 GB, removed after) and the measurement worktree removed; lowest free space 2.3 GB root / 1.4 GB home.

**Left as is.**
- C015 keeps a single TCM disease differential after 异位妊娠 is dropped (the model wrote only two; the filter runs after the M03 top-up). Moving the sex filter before the top-up would restore the second one.
- C061-type 兼证 that the rationale does not explicitly rule out stay with the criteria check (热敷缓解 supports cold).
- Same-record variance on the customer's odd test records (「XXX天」): syndrome differs between fresh generations in 11 of 50 API records; production reuse returns the same result for identical input. 「外邪犯表，胃气不和证」 (comma-joined name) appears on that record.
- Herb-count preference 69/75 (model variance; the customer calls it a suggestion).
- Owner decisions unchanged: HIS `candidateStatus`, home acupoint care for external/blood-deficiency natures, 五味安神颗粒, Bell's palsy window.

### 10/28 round 28: round 27's leftovers and the customer cases retested in their own request shape (2026-10-28)

The user asked for every leftover of round 27 to be researched online and fixed, and for the customer's cases to be run again to find what else is wrong before delivery. Material: `~/runlogs/r1018/work/r1040/` (`p100c.json` = the customer's 100-case set converted to the customer API shape by `to-cust.py`, `measure.sh`, `replay/gate.mjs` + `replay/medicine-label.mjs`, `cp/cp.py` (runs on an rsync copy in `/var/tmp/r1040-cp`, so it can run during a measurement), `probe/`, `out/`, `judge/`). Suite `test:r1040-main`.

**New test coverage.** The 100-case set had only been run in the page shape. In the customer API shape (`symptoms` with Chinese keys, tongue/pulse/vitals separate, `herbCountPreference` top level) it found two defects the page shape hides (C018, C089 below).

**Fixed, by class** (each with a test and a counter-proof; 19 mutations, all caught).
- **Male patients' TCM differentials** (round 27 leftover C015): the gynecology-only filter ran only on the delivered surface, after the M03 top-up had counted two differentials. `tcmDifferentialDiseaseFitsPatient` is now the one predicate for counting retained rows, the top-up's textbook candidates and the surface fallback.
- **Bell's palsy window** (owner decision left open since round 23): `peripheralFacialPalsyWindow` — 24 h when onset (chief-complaint course, else 「N天前」 in the record) is ≤72 h or unreadable, 48 h after. AAO-HNS 2013: oral steroids within 72 h of onset; York pathway (NICE CKS summary): consider prednisolone for presentation within 72 h. Data in `priority-evaluation-windows.source.json` (`steroidWindowHours`, `windowInsideSteroidWindow`, `steroidWindowNote`).
- **Patent medicines whose label names a syndrome on other organs** (病历2 五味安神颗粒 「适用于心脾两虚证」 for 心虚胆怯证; deferred since round 21): `labelSyndromeNamesOtherOrgan` — organ groups (肝胆 and 脾胃 one group each) of the label syndrome and of the signed syndrome each have one the other lacks. A wider label (二至丸 肝肾阴虚 for 肾阴虚证) is kept. The old coverage comment that accepted 心脾两虚 for 心虚胆怯 is gone.
- **Neutral syndrome, heat-clearing decoction, warm patent medicine** (桂枝颗粒 next to 芩连栀翘 in 芎菊上清丸, round 27 qwen finding): `decoctionThermalByComposition` also reads cold when ≥3 heat-clearing herbs and no interior-warming herbs (温里/补阳/温化寒痰); acrid-warm exterior-releasing herbs in a 疏风清热 formula no longer make it "mixed". Replay over 289 saved patent-medicine rows: 10 changed (五味安神颗粒 5, 桂枝颗粒 4, 参苓白术散 for 肺阴亏损 1).
- **Proposed 兼证 skipped the structural check** (风热犯肺证 got 兼风寒表证 and 治法 「辛温解表」): the claims/group path now goes through `structurallyAdmissibleSecondaryDecision`, i.e. the same `secondaryStructurallyInvalid` as model-written secondaries.
- **A pregnancy denial under 「既往史：」 read as historical** (p100c C018: three reproductive items listed and asked again): for negative statements `isHistoricalContext` ignores record section labels; a positive 「妊娠」 under 既往史 is still past obstetric history. Gate replay over 21,029 records: only C018 changed for this.
- **Red-flag M03 boundary said 「本次不显示具体用量」** while D4 gives dose (customer API record, GI bleed): `m03RedFlagBoundaryReason()` follows `redFlagDoseAuthorizationAllowed()`; the legacy wording stays for `withhold`.
- **Wording**: modification population cautions use `herbBoundaryPopulationLabel` (72-year-old man: no 月经期); model-written 「复评」 → 「再次评估」 in `clinicalWordingForSyntheticPhrases`; 「以泡沫多为主症」 no longer counts as a generic-description lead, so an unrecorded 「无涩痛」 becomes 「未诉涩痛」.
- **Found by the new arm and fixed before the build:**
  - the M03 candidate block still listed 异位妊娠 as a textbook differential for a man (the rationale then wrote 「与异位妊娠的停经出血相区分」); the block's names and gist go through the same `tcmDifferentialDiseaseFitsPatient`;
  - a single-herb patent medicine whose whole composition is already in the decoction is a duplicate (人参口服液 next to 安神定志丸 with 人参; listed as model judgement since round 18);
  - 「清阳不升」「中气下陷」 count as deficiency for patent medicines (same reading as 治则), and a label whose syndrome names only pathogenic factors (热火湿痰饮瘀毒风寒, no deficiency word) is not offered for a pure deficiency syndrome unless the signed method itself attacks (清眩丸 「用于风热头晕目眩」 for 清阳不升证). 燥 and 滞 are not counted: 「肠燥便秘」 stays compatible with 阴虚秘 (round 18 control).

**Researched and left.**
- **Herb-count preference** (69/75): every miss is the model writing 1–2 herbs below the floor; no finalize pruning involved, and none of the misses has a present-symptom modification to promote. A count-triggered candidate patch would need the M04 repair loop to accept a non-T1 trigger and to keep the pre-patch candidate when the patch fails (the generate-verify-patch literature agrees verification must be programmatic, revision bounded). Not done before delivery; the customer calls the count a suggestion.
- **HIS `candidateStatus: invalid` with patent/Western medicines**: the customer has never called `his-scheme` (0 of 480 archived requests), so it does not affect them; left as an owner decision.
- **Home acupoint care for external and pure blood-deficiency natures**: the customer-chosen source (2013 technical specification, nine constitutions) has no such constitution; unchanged.
- **Acute stroke without imaging and blood-moving herbs** (p100c C023): no TCM guideline found that bars 活血化瘀 before CT (TCM literature even studies it in ICH); adoption is already blocked by the red flag; not changed.

**Measured** (local route harness; base = production code f9bc4a68, final = 08ba1a4; the customer's 100 cases in their API shape are new coverage, so their review has no before arm; qwen3.8-max with the same scripts as rounds 26–27):

| | Before | After |
|---|---|---|
| 100 cases, customer API shape: ≥2 TCM disease differentials / pregnancy not re-asked after a denial / herb-count preference | 99/100 / 2/3 / 69/75 | 100/100 / 3/3 / 70/75 |
| Same: red flag where expected / dose where expected / D4 boundary cases dosed | 28/28 / 39/39 / 33/33 | 28/28 / 39/39 / 33/33 |
| 100 cases, page shape (before = round 27 after arm) | red 28/28, no over-call 48/48, ≥2 differentials 100/100, herb count 69/75 | 28/28, 48/48, 100/100, 71/75 |
| Customer 10 × 3: disease, syndrome, formula identical across runs and equal to the standard answers | 10/10 | 10/10; no red flag on any; 病历2 no longer gets 五味安神颗粒 (or 人参口服液) |
| qwen, customer 10 × 3, 8 columns | every column ≤1 per run (one 西医: 病历5 「乏力待查」) | same (one 西医: 病历5) |
| qwen 1.1 rubric, 62 customer API replays (before = round 27 after arm) | T 93.5, R 98.4, Q 96.8, K 90.6, L 96.8, W 98.1, others 100 | T 98.4, K 97.0, others 100 |
| qwen 1.1 rubric, 100 cases customer shape | — | T 97, Q 98, K 97.2, L 99, others 100 |

- Replays: gate over 21,029 records — 18 Bell's palsy windows 48 → 24 h (onset ≤3 days) and C018 needs_information → ready, nothing else; patent-medicine direction over 415 saved rows — 16 changed (五味安神颗粒 5, 桂枝颗粒 4, 清眩丸/四正丸 for 清阳不升证 6, 参苓白术散 for 肺阴亏损 1); duplication over 283 rows — 7 changed, all 人参口服液 next to 人参.
- Counter-proofs: 24 mutations, all caught.
- Remaining qwen findings are model-written: 「未诉内出血休克表现」 next to a recorded BP 88/56 (C062), a primary 肝郁气滞证 whose own rationale says 「暂不立肝郁证」 (C073), 抗感口服液 matched from a sore throat three weeks ago (C080), 「局部疼痛活动受限」 not in a record that says only 「肌肉拉伤」.
- Latency: the local runs overlapped with other sessions' test jobs and my own replays (stage medians 1–6 s higher), but the per-call model durations in the logs were unchanged; production smoke after the deploy: M03 P95 18.0 s, M04 P95 12.9 s.
- One shard of the API run was OOM-killed when the gate replay ran next to it (other sessions were also running vitest/tsc); the missing cases were rerun. Do not run the 1.8 GB gate replay next to a measurement.

**In production (08ba1a4, deployed 2026-10-28 about 10:30 Beijing; tag `20261028-08ba1a4-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (288 suites registered); `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 18.0 s, M04 P95 12.9 s). Probes, customer shape on hospital-b: 病历2-type record no patent medicine; 流涕 record no 桂枝颗粒; 风热犯肺 record no 兼证 and no 辛温解表; GI-bleed red flag 「风险解除前本方不能正式采纳」; C018 no reproductive items; C023 no 月经期; Bell's palsy 2 days 「24小时内到神经内科或面瘫门诊」. Page shape on hospital-a: C015 differentials 腹痛、胃痛 and no 异位妊娠 anywhere. Container log before the replacement: `~/telemetry-archive/container-pre-8527746-*.log.gz`. Rollback: image `tcm-cdss:20261027-8527746-prebuilt` with `docker-compose.yml.pre-08ba1a4`.
- **Local build:** root had 4.2 GB, /home under 1 GB (other sessions' /tmp work). The build tree was put on root with a plain copy of `node_modules` (a /var/tmp copy of `prebuild-local.sh` with `cp -a` instead of `cp -al`, because the source worktree is on /home); the webpack cache alone was 2.2 GB and root fell to 294 MB before it was deleted. Next time delete `.next/cache` as soon as `PREBUILD_OK` prints, or free more space first.

### 10/29 round 29: the customer's red banner reads `clinicalFacts.redFlags` (2026-10-29)

The user forwarded two red-flags requests for the same case (2115682236370923520, clinic 90000405): the first gave no red banner on the customer's page, the second did. Material: `~/runlogs/r1018/work/r1041/` (`case/` both runs' requests and responses from the response archive, `replay/` (`gate.mjs`, `surface.mjs`, `names*.mjs`), `cp/cp.py` + `counterproofs.json`, `med.mjs`). Suite `test:r1041-main`; red-flags checks in `test:api-doc-field-parity` (DOC-07/08).

**What drives their banner (the round-24/25 unknown, now settled).** The two responses' `safetyGate` were byte-identical (no red flag, needs_information), and the M02–M05 responses carried the same red-flag content. The only difference: the second record added 「否认疫区旅居史」 to 个人史, and `clinicalFacts.redFlags` then held two `status: negative`, `urgency: routine` entries (「否认疫区旅居史」, 「否认粉尘、毒物…」). Their panel shows a red banner whenever that array is non-empty. The 10.26 banner records match too: in that round's replays (`r1036/eval1026/rf/out-*.json`, `factsRedFlags`) every banner record had entries there (感冒 sepsis/routine, 胃痛半月 cardiac/routine, 荨麻疹 anaphylaxis/negative, 月经先期 obstetric/clarify in some draws only — the 「第二次测才报」), the no-banner records had none.
- **The cause is ours.** Interface doc §4.7 listed top-level `redFlags` 「命中红旗项」 and `advisories` since 8/07; the response never had them (only `safetyGate.redFlags` / `.advisories` / `.status`), and §4.7 did not mention `safetyGate`. `test:api-doc-field-parity` only checked the M03/M04 fixtures — the fourth "documented path the implementation lacks" (after `patentMedicines`, `modifications`, `riskAssessment`).
- **Impact:** of the customer's 20 red-flags responses since 10/26, 6 had entries in `clinicalFacts.redFlags`, 1 was a real red flag; on the current code 5 of the 26 10.26 records would still show a banner without one.
- **Fixed (interface frozen; the doc already listed these fields):** the red-flags response now carries top-level `redFlags` / `advisories` (copies of `safetyGate`'s, both branches, `documentedRedFlagFields`); §4.7 lists every real field plus a `safetyGate` table and says the banner keys on `safetyGate.status === "red_flag"` and that `clinicalFacts.redFlags` records denials too. DOC-07 calls the real route (facts layer off, fetch blocked) and requires every §4.7 row to exist in the response and every top-level response key to be in §4.7; DOC-08 pins top-level = `safetyGate`. The customer was asked to switch their banner to `safetyGate.status` / `redFlags`.
- **Not done, on purpose:** stripping entries from `clinicalFacts.redFlags`. It is the gate's own signed input, and its positive `clarify`/`routine`/`urgent` entries would light their banner anyway.

**Doc sweep, same class.** M02 §4.3 still said V2.35's "urgent screening question plus one more" and had a two-question example; `questions[].options` was undocumented. M05 §4.6/§5.3 listed 「审方范围、录入质量提示、用药风险分级、随访计划」; the real sections are 处方安全总评 / 随访管理方案 (with 整体状态评估) / 生活管理. All corrected (V2.52).

**Three side defects from the same responses.**
- 「已提及当前用药但缺少药名/剂量/频次」 for 「自行服用“藿香正气水”」: `NAMED_MEDICATION` had no 水 form. `medicationTextNamesDrug` also accepts a name from the precautions' own reader (`recordedMedicationMentions`) when it ends in a ChP dosage form (closed set, incl. 水/液/露/合剂/糖浆) or is quoted in the record. The first cut (any reader name not ending in 药) changed 144 corpus labels, many from analysis prose (「服用激素导致…」); the final rule changes 36, all with a real drug name. Gate replay over 21,084 records: only that wording changes.
- 「您已自服**广**藿香正气水」: the prescription listed 广藿香, so `withMentionsAlignedToTableNames` aligned the 「藿香」 inside the medicine name. It now takes `medicineNames` (record drugs from the required precautions, recommended `patentAndWestern`, label-catalog names in the line via `labelledMedicineNamesIn`) and leaves mentions inside them alone — except names that are themselves herb names: the catalog also has 黄芩片/黄连片, and the first cut stopped 方义 「黄芩片」 from aligning to 黄芩 (5 of 1,808 stored results, caught by the replay).
- 「目前无服务器红旗提示」 in `management.redFlagLoop` (830 places in stored results since 10/14): the M03 prompt said 「承接服务器红旗」. Prompt reworded; the delivered surface rewrites 服务器/服务端红旗 → 急危重征象. 「系统红旗」 was in the first cut and turned 「呼吸系统红旗」 into 「呼吸急危重征象」 (replay); removed.
- Delivered-surface replay, old vs new on 1,808 stored customer M03/M04 results: 827 changed, all `redFlagLoop`.
- Counter-proofs: 18 mutations, all caught (one equivalent mutation dropped: the precheck alone masks the regex).

**In production (6876a81, deployed 2026-10-29 about 18:20 Beijing; tag `20261029-6876a81-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (289 suites + 4 fresh-artifact suites); `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 20.0 s, M04 P95 15.9 s). Probes on hospital-b:
- **red-flags:** the response has top-level `redFlags`/`advisories` equal to `safetyGate`'s for both records of the customer case and a GI-bleed control (red flags at top level). The customer's first record got two `clarify` entries in `clinicalFacts.redFlags` on this fresh extraction, still with no red flag, which is the variance that lit their banner.
- **Labels and wording:** 「已提及当前用药但缺少剂量/频次」 for 藿香正气水.
- **Full chain (both records):** with 广藿香 in the prescription the precaution keeps 「藿香正气水」, and no 「服务器红旗」.

Rollback: image `tcm-cdss:20261028-08ba1a4-prebuilt` with `docker-compose.yml.pre-6876a81`.
- **Local build:** the first prebuild was OOM-killed (swap already full from other sessions). A 1 GB temporary swap file on root plus a watcher that drops `.next/cache` below 250 MB free got it through. Root still fell to 218 MB right after `PREBUILD_OK`, because the 2.2 GB webpack cache is written last. The cache and the swap file were removed at once.

### 10/29 round 30: the leftovers of the customer's 10/29 test, by class (2026-10-29)

The customer tested on 08ba1a4 the same day (15 chains, 8 records, all 200; reviewed in round 29's material `~/runlogs/r1018/work/r1041/today/`). Round 29's deploy fixed most of what they hit; the user asked for the rest to be fixed and shipped. Material: `~/runlogs/r1018/work/r1042/` (`today.json` = their 15 chains with their own answers, `measure.sh`, `compare.py`, `replay/` (`gate.mjs`, `surface.mjs`, `western.mjs`), `probe/`, `cp/cp.py` + `counterproofs.json`, `out/`). Suite `test:r1042-main` (15 checks; 39 mutations, all caught).

**Fixed, by class.**
- **A child's record with adult reproductive entries** (1-year-old girl: 个人史 「月经周期 13天，有痛经史」, 婚育史 「配偶体健，备孕」). The conception tier had no age bound, so the page said 「备孕期间服药，如月经逾期请先验孕」, the rationale checklist made the model explain 「痛经史为既往宿疾」, and nobody flagged the contradiction.
  - `REPRODUCTIVE_STATE_MIN_AGE_YEARS = 10` (clinical-state) is the one floor: `pregnancyScreenRequired`, `conceptionWithoutPregnancyOrLactation(text, ageYears)` (tier via `labeledAgeYears` of the grounding text, required precautions via `authoritativePatientAgeYears`) and the new reader.
  - `ageImplausibleReproductiveStatements(state)` (diagnosis-safety): under 10, comma clauses of the record (mother/birth/feeding clauses removed by `maternalStateText`, section labels such as 「婚育月经史：」 stripped) that the conception/pregnancy/lactation assessors read as positive or possible, or that name a spouse (配偶/丈夫/爱人, unless negated), marriage or 孕N产N; menstrual entries count only under 8 and not when the chief complaint is a puberty visit (性早熟, breast development, vaginal bleeding, 初潮/月经来潮) — 《中枢性性早熟诊断与治疗专家共识（2022）》: menarche before 10 is precocious puberty, a disease to see, not an entry error.
  - Consumers: a `safetyGate.advisories` line (「病历记录的「…」与患者年龄（1岁）不符，可能录入有误，请核实；辨证与注意事项未采用这些记录」), a 【病历与年龄核对】 paragraph in the M03 and M04 prompts, and `rationaleFindingsChecklist`/`chiefComplaintFindings` skip those facts. Dose still follows the registered age (pediatric fraction, the safe direction); the gate's pregnancy/lactation reading is unchanged.
  - Replay found two false positives in the first cut, both fixed: a 9-year-old precocious-puberty visit (「乳房变大一段时间，近期月经突然来潮」) and the customer's template placeholder 「个人史，月经史」.
- **Cupping for infants and toddlers.** 《刺法灸法学》（十三五）拔罐法禁忌证 「婴幼儿…不宜拔罐」, 注意事项 「妊娠妇女及婴幼儿慎用拔罐方法」. `tcmTreatmentProjectExclusionReason` excludes cupping for the neonate/infant/toddler stages of the pediatric dose table (under 3). Needling and auricular cards keep their pediatric notes.
- **「2月余」 is below a 3-month threshold.** Approximate course spans (余/多/+) have an exclusive upper bound (`recordCourseDays().upperExclusive`, `recordCourseBelowThreshold`), so 「失眠…2月余」 + 「慢性失眠障碍」 becomes 失眠障碍 (ICSD-3 / 《中国失眠症诊断和治疗指南》: chronic ≥3 months). Replay over 1,416 saved diagnoses: only that case changed.
- **Template text on treatment cards.** The delivered surface drops catalog clauses 「…由（现场/具备资质的）医师复核（后确定）」 and scope sentences containing both 适用于 and 不适用 (「适用于成人普通急性/亚急性咳嗽…；流感…不适用」). 「孕期禁忌穴位和操作由医师现场决定」「距离和热度由医师控制」 stay.
- **Tier words in the Western rationale.** 「作症状层面工作诊断」「作为当前工作诊断」「的工作判断」 → 初步诊断/判断 (keeping 的), 「暂以症状层面诊断」 → 症状诊断, clause-final 「症状层面」 → 症状诊断, 「仅达症状层」 → 症状. The prompt lead-in 「事实模式→工作判断」 is now 「已记录事实→为什么是这个诊断」.
  - **Do not put a wording ban in that prompt.** The first version added 「不写“工作诊断”“症状层面”这类分级用语」 to the Western rationale instruction; the TCM half (same prompt) then dropped the lineage lens sentence in 6 of 6 runs (2 of 3 with the old prompt). Wording is fixed on the delivered surface instead; `test:r1042-main` 5.1 pins the absence of the ban.
- **The lineage lens sentence.** Two predicates disagreed: the rationale rewrite recognised only 「以下按常规辨证处理」/「从…看」, the foreign-lens filter only 「〈派名〉学派看…」. `isLineageLensSentence` / `lineageLensSubject` / `LINEAGE_LENS_SUBJECT` now live in `tcm-lineages.ts`; a coverage rewrite that drops the lens gets it appended back. The bigger cause was the prompt order: the 【辨证依据要交代的已记录表现】 checklist is the last thing in the M03 prompt, and the model ended the rationale after the checklist (local, 扶阳 风寒 case: lens 0/6 with coverage on, 2/2 with it off). The checklist now ends with a reminder naming the chosen school, and when the checklist is empty a 【辨证依据末句】 paragraph carries the reminder alone (the 1-year-old: 0/4 → 3/3).

**Measured** (local route harness, the customer's own 15 chains with their own answers, ×2 per arm; old = 03ee8b4d = production 6876a81's clinical code):

| | Old | New |
|---|---|---|
| 1-year-old: 备孕/验孕 precaution, 痛经 in rationale, cupping card | 1/2, 2/2, 1/1 (one run non-dose) | 0, 0, 0; age advisory 2/2 + 3/3 targeted |
| Lens sentence, 扶阳 风寒 / 风热 / 温病 暑湿 | 3/4 / 4/4 / 3/4 | 4/4 / 4/4 / 3/4 (the miss kept only the tail 「未见入营入血之舌绛、斑疹」) |
| Card text 「复核后确定」「适用于成人…」 | 2 cards | 0 |
| Non-dose pages | 2/30 (a 加减 herb's unsupported heat-clearing claim exhausting repair; one herb over its sanity ceiling) | 0/30 |
| Disease / syndrome identical across arms | 15/15 records | |

- Customer 10 × 2 and held-out 32 on the new code: disease and syndrome equal the standard answers 20/20 and 29/29; no non-dose page; red flags only on the three expected held-out cases.
- Gate replay over 21,084 records: 5 changed, all the 1-year-old's calls (advisory added, conception tier off). Delivered-surface replay over 3,025 stored results: 209 changed, all wording (Western rationale 199, cards 3, resolution reasons 5, TCM rationale 2).

**Left as is.**
- The two old-arm non-dose pages are model variance, but their shape is a known class: a modification row whose claim fails `unsupported_high_impact_heat_clear` exhausts repair and sends the whole page to non-dose. Dropping just that modification row at finalize would be the class fix (done in round 31).
- Needling cards for a 1-year-old stay (textbook pediatric note: 浅刺、不留针、不能配合者改用小儿推拿).
- An auricular card can carry the needling line 「补泻手法、进针深度以现场查体为准」 (production probe, 扶阳 风寒 case); pre-existing card text.

**In production (6217641, deployed 2026-10-29 about 20:35 Beijing; tag `20261029-6217641-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (290 suites + 4 fresh-artifact suites; the first run stopped on `test:r1019-western-r3`, which deep-equals the course span and needed the new `upperExclusive` field). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 19.9 s, M04 P95 14.5 s). Container logs were archived before the replacement. Probes on hospital-b with the customer's records (regenerated): the 1-year-old gets the age advisory, a 扶阳 lens sentence, no cupping card and no 备孕 line; the 扶阳 cold case has its lens sentence; the 46-year-old's cough cards carry no template text; 「失眠…2月余」 is 失眠障碍; the vertigo rationale has no tier words. Rollback: image `tcm-cdss:20261029-6876a81-prebuilt` with `docker-compose.yml.pre-6217641`. Host 14 → 9.7 GB during the deploy (other projects writing); our 8527746 image and the 8527746/08ba1a4 build contexts were removed (11 GB), logged in `~/telemetry-archive/cleanup-20261029.txt` on the host.
- **Local build:** root had 5.1 GB and 5 GB of memory plus 1 GB of swap were free, so no temporary swap was needed; a watcher would have dropped `.next/cache` below 350 MB free (it never fired, lowest 1.5 GB). The build tree is on root with a plain `cp -a` of `node_modules` (`~/runlogs/r1018/work/r1042/prebuild-cpa.sh`); the 2.2 GB cache was deleted right after `PREBUILD_OK`.

### 10/29 round 31: the two leftovers of round 30 (2026-10-29)

The user asked for both round-30 leftovers to be fixed, tested and shipped. Material: `~/runlogs/r1018/work/r1043/` (`cp/cp.py` + `counterproofs.json`, `replay/mods.mjs`, `measure.sh`, `out/`). Suite `test:r1043-main` (6 checks; 11 mutations, all caught).

- **One modification row sent the whole prescription to a non-dose page.** The finalize filter (`dropUnsupportedM04ModificationDirections`) dropped only rows whose direction *opposes* the signed therapy (`m04HerbOpposingDirectionIssue`, i.e. waive=true), while the M04 safety floor (`m04SafetyContractIssue`) rejects every *unsupported* high-impact direction, dose text and unknown herb. A row such as 「若咽痛明显，加黄芩（清热泻火）」 on 肺胃气逆证 survived finalize, survived two repair rounds, and the floor turned the page non-dose (round 30's old arm, 1 of 2 non-dose pages). Both now read one exported predicate, `m04ModificationSafetyIssue(modification, prior, isKnownHerbName)`; finalize drops just the rows the floor would reject (deletion only; textbook conditional modifications keep their exemption from the direction check). Two guards masked each other in the first counter-proof: an unknown herb with a dose fails the pharmacopoeia dose check first, so the test row for the unknown-herb branch carries no dose.
  - **Replay with the route's own prior.** The prescribe route checks against `prescribeWorkingPriorReasoning` (Western supporting facts restored from the record), and so does finalize. A first replay that used the delivered M03 (supporting facts emptied) reported 4 rows dropped in 2 saved prescriptions; with the working prior the replay over 728 delivered prescriptions (1,836 modification rows) changed 0.
- **Auricular cards carried body-acupuncture wording.** 「补泻手法、进针深度以现场查体为准」 was appended to every adult auricular card. Cards whose content uses needles (毫针/埋针/揿针/电针 — the same `EAR_NEEDLING_PRESENT` predicate that `auricularMethodsForChild` uses to strip needling for children) now say 「用毫针时刺入深度以0.1～0.3cm为宜，可达皮下或软骨浅层；刺激强度依病情、体质与耐受调整」 (《针灸学》十三五 耳针法, local corpus line 114942: 「针刺深度以0.1～0.3cm为宜，可刺入皮下或软骨浅层……刺激强度和手法依患者病情、体质、证型、耐受度等综合考虑」); press-seed-only cards and children's cards carry nothing. Acupuncture cards keep their line.

**Measured** (local route harness, customer request shape, same day; round 30 = r1042's arms on 6217641's code):

| | Round 30 | Round 31 |
|---|---|---|
| Customer's 10/29 chains ×2: modification rejections in the logs / non-dose pages / modification rows / empty 加减 | 6 / 0 / 80 / 1 | 0 / 0 / 82 / 0 |
| Auricular cards carrying 「补泻手法」 (today ×2, customer 10 ×2, held-out 32) | 18 / 13 / 17 | 0 / 0 / 0 |
| Customer 10 ×2 / held-out 32: disease and syndrome equal the standard answers | 20/20 / 29/29 | 20/20 / 29/29 |
| Prescribe median (today, customer 10, held-out) | 10.7 / 11.0 / 10.9 s | 10.9 / 10.6 / 10.5 s |

**In production (293fd81, deployed 2026-10-29 about 21:58 Beijing; tag `20261029-293fd81-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (291 suites + 4 fresh-artifact suites; the first run stopped on `test:repair-guidance`, which requires a repair hint for every returned reason code — the shared predicate first returned bare `incomplete`/`unaudited_dose`/`unknown_herb` and now returns the floor's full `modification_N_*` codes). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 18.2 s, M04 P95 13.6 s). Container log archived before the replacement. Probes on hospital-b with the customer's 10/29 records (regenerated): all four chains dosed with their 加减 rows; the 1-year-old's auricular card is press-seed only with no needling line; the 扶阳 cold and vertigo cases' auricular cards carry the ear-needling sentence; acupuncture cards keep 「补泻手法、进针深度以现场查体为准」. Rollback: image `tcm-cdss:20261029-6217641-prebuilt` with `docker-compose.yml.pre-293fd81`. Host 20 GB free after the deploy; nothing removed.
- **Local build:** the first prebuild was OOM-killed (other sessions' jobs); a 768 MB temporary swap file on root got it through (lowest root free 720 MB). Cache and swap file removed right after `PREBUILD_OK`.

**Left as is.**
- Modification rows the floor would reject are now dropped, not repaired; a prescription whose every 加减 row fails keeps an empty 加减 (none in the measured runs).
- Children's needling cards keep the textbook pediatric note (round 30).

### 10/31 round 32: the customer's 10.29 evaluation — what their panel reads, proposer + verifier, modification floor (2026-10-31)

The customer's document (`【2026-10-29】灵犀中医医学评测.docx`) scored 15 records × 20 items. The user decided: change `clinicalFacts.redFlags` directly; they will take the panel-source questions to the customer themselves; 淡竹叶 follows the 《方剂学》 wording; do both new narrow checks; solve the rest by algorithm rather than word patches. Material: `~/runlogs/r1018/work/r1044/` (`eval1029/`, `c15.json` = their 34 distinct records with their own answers, `measure.sh`, `compare.py`, `judge*.sh`, `cp/cp.py` 68 mutations, `replay/`, `probe/`). Suite `test:r1044-main` (41 checks).

**Provenance first.** Every complaint was searched against the 10/28–10/30 archived responses. Their panel's 推荐西成药, 检验检查, 复诊计划 text and the banner sentence 「暂不提供后续诊疗建议」 are **not ours** (they never show our `patentAndWestern`). 100% of their M02/M03/M04 requests since 10/29 carry `regenerate=1`, which bypasses reuse and the no-answer precompute: that is most of their "same record, different output" and of their ~13 s M03. Interface doc §3.12 now says so; the user is raising these with the customer.

**Fixed, by class.**
- **Banner.** Of 49 red-flags responses (10/26–10/30), `clinicalFacts.redFlags` was non-empty 19 times with one real `red_flag`, because denials and clarify items live there. API callers (`x-cdss-api-token` / Bearer) now get it non-empty **iff** `safetyGate.status === "red_flag"` (`delivered-clinical-facts.ts`, synthesized from `gate.redFlags` for deterministic-only red flags). The page keeps the signed record; the internal two-readers check still sees denials. Interface doc §4.7.
- **Vital numbers.** The facts model read a toddler's RR 26 as instability. `withoutCodeClearedVitalFindings` drops a `vital_instability` finding whose quote has a number, without an escalation rationale, when the code's age-banded check clears every reading **and** it is the only urgent finding (黑便 + BP 94/60 + P 112 keeps it; found by the gate replay). `trustedInputText` now labels vitals (「呼吸 26次/分」), except when the HIS field already holds vitals: a stale top-level `vitals` must stay unparseable to the gate (`test:safety-mutations`). This reverses the 10/14 revert, which rested on rf-lowtemp; that case now has a deterministic floor. A/B on 8 records × 5: gate identical in 40/40, rf-lowtemp red 5/5 both arms.
- **Not done, on purpose: facts urgency prompt.** With the projection, none of their four "过度红旗" records has a banner or a gate red flag, so a prompt change would only risk the safety layer.
- **Modifications.** Floor of 2 rows (`MIN_DELIVERED_MODIFICATIONS`): model rows → textbook rows → shape-valid conditionals. Before: 9 of 130 outputs had fewer than 2 in the three customer/held-out sets. Same herb by identity (教材 乌贼骨 = 海螵蛸; literal comparison dropped the row). A textbook entry that pairs a cold herb with a warm one is not split into the cold herb alone (脾胃虚寒 + 黄连 from 「加黄连、炒吴茱萸、乌贼骨、煅瓦楞子」; two-herb entries such as 交泰丸 are added together). A condition whose tongue/pulse contradicts the record is rejected in the compiler and **removed from the prompt** (肺卫不固, 舌淡脉细弱: 「若兼有阴虚，而见舌红、脉细数，加麦冬」; compiled-only left the model's slot wasted). When the syndrome has no textbook row, the row of the same formula supplies them (`textbookRowForFormula`, 心脾气血两虚证 → 归脾汤 under 不寐). `m04-modification-fit.server.ts` asks two vendors whether a model-written herb fits its symptom; it flagged little, so most of 白芍's fix is the same-formula row. `CDSS_M04_MODIFICATION_FIT`.
- **Formula analysis.** 《方剂学》 commentary goes into the M04 prompt as 【方解依据】 (`formula-textbook-commentary.ts`, 230 formulas). 竹叶 was treated as a foreign herb and its clause deleted; a suffix short form of an own herb with no dose record of its own is now that herb. `withEveryHerbExplained` adds a line for any table herb the analysis misses (5% of 1,073 stored). Guide herbs: `omittedGuideHerbNote` writes 「原方以生姜、大枣为引，煎时可酌加」 in the usage line from the catalog or the commentary (「引用生姜、大枣」), not for 生姜 when 干姜 is present. Same-source herbs: `tcm-same-source-herbs.source.json` keeps one unless the catalog or commentary has both (厚朴温中汤).
- **Proposer + cross-vendor verifier (`cross-model-small-task.server.ts`).** Two free votes multiply two samples and lose true findings (round 26's AND lesson): the same 咳嗽痰多 record got 「化痰」 from one model and nothing from the other. Now deepseek proposes, qwen answers yes/no on that one claim, and the proposer enumerates first because field order is reasoning order: `m03-method-coverage` lists every symptom group with `coveredBy`, `m03-lens-consistency` lists every judgement with `against`. Asked directly, 「湿重于热」 got no finding twice; enumerated, it was found. Verifier prompts state the clinical convention; the first strict wording rejected 化痰 and 高血压病.
- **Anchoring overwrote the verified item.** Traces showed 化痰 proposed and verified, then gone: `withDeterministicFormulaReferences` replaces 治法 with the textbook text. `therapy.verifiedMethodItem` carries it through anchoring and is deleted on the delivered surface.
- **Western.** A symptom-level or generic 综合征 name asks whether a chronic disease stated in the record is a common cause of the chief complaint (高血压病史 + 头晕 → 高血压; 冠心病 for 乏力 refused). 慢性失眠障碍 → 慢性失眠 (`western-name-preferred.source.json`). ICD synonyms are only sought for names outside ICD and the criteria table (围绝经期综合征 had become 女性更年期综合征). Model quotes often copy the section label; `quoteGroundedInText` strips it, or the link never reached the verifier.
- **Syndromes.** A compound name outside the criteria table is checked organ by organ (肺胃热盛 → 肺热炽盛 + 胃热炽盛; before it was skipped). Deficiency elements use a breadth path (≥3 manifestations, 面色萎黄、爪甲色淡、毛发枯槁 against 血虚证's narrow key points); 立兼证 still uses key points. Grouped diseases (虚劳) name the composite when a second type passes.

**Latency.** The new checks first ran serially after the others (M03 about +2.5 s). They do not depend on those results, so they now run in the same `Promise.all`; `withVerifiedMethodItemFrom` applies only the verified item, `withLensFrom` replaces the sentence only if it is still there.

**Measured** (same day; old = a8d00b32 = production 293fd81's clinical code; qwen3.8-max).

| | Old | New |
|---|---|---|
| Customer's 34 records × 2: fewer than 2 modifications / tongue-pulse conflict rows / 生姜+干姜 / 高血压+眩晕 unlinked | 1 / 6 / 2 / 2 | 0 / 0 / 0 / 0 |
| Customer's 34 records × 2: gate `red_flag` | 2 | 0 (no red flag expected) |
| Customer 10 × 3: fewer than 2 modifications | 4 | 0 |
| Customer 10 × 3: disease, syndrome vs old arm | | 30/30, 30/30 |
| Medians M03 / M04, customer 10 | 11.4 / 10.7 s | 10.6 / 10.2 s |
| Medians M03 / M04, 34 records | 16.2 / 11.4 s | 16.4 / 11.8 s |
| 21,149-record gate replay | | 2 changed before the "only urgent finding" guard; that guard removes them |

- New arm, qwen: customer 10 × 3, 0 failures in all 8 columns, with the 10.29 criteria added to the brief; held-out 32, every block 100 except 煎服法 96.6 (S131 滑石 先煎 per ChP, the known judge disagreement); customer's 34 records on the 1.1 rubric, 100% on every row. **That rubric is saturated and cannot show this round's effect; the deterministic rows above are the evidence.** The old arm's reviews were not finished: qwen slowed to about 2 per minute, so they were cut.
- 100-case page set (new arm): red flags 28/28, boundary dose 33/33, M03 complete 100/100, differentials ≥2 100/100. 9 of 100 still have fewer than 2 modifications, when neither textbook nor model gives a usable row.
- Same-record variance did not improve: 34 records × 2 syndrome identical 33 → 32, 治法 22 → 20. Most of what the customer saw is `regenerate`.

**Left as is.**
- 心气虚证 still appears occasionally for the 气血两虚 record (1 of 8 local runs; 0 of 2 on production) when the element check does not pass; the promotion to a composite name fires only then.
- 淡竹叶 is usually written 「清热除烦」 or 「清热生津」; the customer's 「治上焦如羽」 reading is not the textbook's, so the user will explain the wording.
- 白芍-type model judgement: the fit check rarely fires.
- 「失眠障碍」 stays for courses under 3 months; ICSD-3 「短期失眠」 was not forced.

**In production (ed52175, deployed 2026-11-01 about 00:25 Beijing; tag `20261031-ed52175-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:release` green (293 suites + 4); `verify:deployed-image` passed; `regress:prod-smoke` 0 failures. Probes on hospital-b: records with denials and the toddler's RR 26 → `clinicalFacts.redFlags` empty; 呕血 → 2 entries with `red_flag`. 10 of the customer's 34 records: all stages 200, 治法 includes 化痰, Western 高血压, 2+ modifications, no 麦冬/黄连 rows. Cold M03 about 14 s, M04 about 12 s. Rollback: image `tcm-cdss:20261029-293fd81-prebuilt` with `docker-compose.yml.pre-ed52175`. Container log before the replacement is in `~/telemetry-archive`.
- **The deploy's packaging step took over 9 minutes on the host,** and my `timeout 580` killed the local script mid-build (image built, container not replaced). Run the deploy with `setsid nohup`, not a foreground timeout; rerunning it was safe.
- **`ps | grep "[x]yz"` in a kill loop matches the shell running it when the command text contains the literal form** (exit 144). Kill by PID from a separate command.
- **Local build:** root had 3.7 GB after removing my worktrees. `prebuild-cpa.sh` in the round directory copies `node_modules` once from the main checkout and uses `rsync --link-dest`, which saves about 1.4 GB over the round-30 version.

### 11/1 round 33: rules that decided clinical content by string match (2026-11-01)

The user pointed out that round 32's fixes (乌贼骨/海螵蛸, 竹叶, 舌脉 conditions, 化痰 overwritten, compound names skipped) were all string or table matching, and that more testing would keep finding the same class. Measured first, then fixed by class. Material: `~/runlogs/r1018/work/r1045/` (`cases/` 71 synthetic + 50 public records, each with oracles written before running; `scan/`; `judge-k.mjs` class rubric; `judge-d.mjs` change audit; `tally2.py`; `cmp.py`; `cp/cp.py` 41 mutations, all caught). Suite `test:r1045-main`.

**New measuring tools, now the sensitive ones (the 1.1 rubric is saturated).**
- **Model output vs delivered:** `scripts/audit/capture-model-output.mjs` (`node --import`, `TRACE_DIR`, `TRACE_CASES`) saves each model call's output; `scripts/audit/model-vs-delivered.py` diffs raw M03/M04 against the delivered fields, plus oracles and independent readers. Trace attribution: the fingerprint misses when the prompt does not carry the record verbatim; the audit also matches M04 by herb overlap. r1 and r2 of one key overlap in time, so raw is picked by best match.
- **Textbook self-test (in the gate, ratchet ≤29):** the rules run on 《方剂学》 commentary × that formula's composition. Before: 62/139 commentaries had clauses deleted.

**What was wrong, and the fix.**
- **治法.** Anchoring replaced the model's method with the textbook's; `verifiedMethodItem` only protected items the check had added, and the check compared against the model's own text, so a model-written 化痰 counted as covered and was then overwritten. 55/155 outputs lost a model-written item (制酸降逆, 温化寒饮, 清胃泻火). `completeMethodCoverage` now asks against the method that will be delivered (the textbook's whenever a row exists, also when a secondary is still present: a parallel check may withdraw it). Candidates are the model's items missing from it, plus items from two proposer samples (`proposeTwiceThenVerifyAll`: deepseek twice, temperature 0 and 0.4); qwen verifies each, an item both samples proposed gets a second opinion. Verifier wording defaults to true with four false cases: the first wording said true 9/150. Up to two items, five in total. qwen as a proposer was tried: p50 2.7 s, M03/M04 about 2 s slower, and worse proposals.
- **Verifier payload.** The check sent `recordText.split("\n").slice(0, n)` as the chief complaint, which is the patient header. Both this check and the Western chronic-disease link now get the real chief complaint (C06 高血压 + 眩晕 had been rejected 2/2).
- **方义.** `formulaAnalysisHerbMentions` slides over text with no segmentation, and 4672 of 6461 aliases are `unique_source_backed`, an unreviewed dataset: 血通→千年健, 能消→威灵仙, 重药→鱼腥草. 「牛膝活血通经」 became 「牛膝活经」. A mention now counts as foreign only if the name is reliable (not that status, or in `tcm-herb-usage-names.json`, built by `build-herb-usage-names.mjs` from textbook and catalog compositions; processing prefix must leave two characters) **and** it sits in herb position (start, or after a connector): 「宁神益智」 is not 益智. Doing this inside `formulaAnalysisHerbMentions` would change other readers, so only the foreign decision uses it. 属名 candidates count as own (芍药 ⇒ 白芍). 「并制半夏之毒」: 制 followed by 之/毒/燥… is a verb and is not stripped.
- **加减.** Prompt entries carry IDs (E3, stable under filtering); `textbookEntry` selects them and the condition comes from the table, not from matching the model's echo. Two-herb entries bring their partner, deduped. The floor counts distinct conditions (`distinctModificationConditions`): 12/152 reached 「two rows」 with one condition. Compile fills to three conditions, cap four rows, single-herb entries first. Model conditionals are allowed next to textbook rows (`textbookThin` is gone); 39 rows in 155 had been dropped for that. `m04-modification-fit` now checks every row against the record (contradiction needs a verbatim quote, misfit only on model or borrowed rows and only while two rows remain). `modificationConditionTonguePulseConflict` stays as the fast prompt filter: it caught 6 of 22 probe contradictions on its own. Same-source additions are dropped. Borrowed rows (another disease's row for the same formula) need same-class syndrome (≥2 shared characters), 内科 or the same department, get no direction exemption, are labelled `model_inference`, and are never auto-filled: a burn row had been given to 外感发热, 硬肿症 to an adult 痹证.
- **兼证.** 126/241 delivered names missed the criteria table and were silently kept. `compoundCriteriaEntries` scores shared nature characters then fewest extras (痰热郁肺 → 痰热壅肺证, was 风热犯肺证); `elementCompositeCriteriaEntry` composes 气阴两虚, 痰瘀互结…(table in `tcm-secondary-syndrome-structure.source.json`); then the textbook row by name; a remaining miss logs `m03_secondary_criteria_miss`. A disease name is not a syndrome (「月经先期」). ≥4 independent findings with ≥1 on the key points counts as a group: the key-point splitter produces items like 「舌色青紫等」, and 6 findings of 血瘀 had failed.
- **Other.** A regimen quoted verbatim from the record is not an instruction (`m03DoseLevelInstructionFindings`): 2/50 public records with an old prescription spent 160 s and landed on the placeholder saying the model service was down. `X加减` whose composition equals X becomes X unless the analysis claims edits. Guide-herb note: `/[姜枣]/` matched 酸枣仁, so 归脾汤 never got it. `textbookRowForFormula` ignores dosage form. Formulas in a combined textbook row with their own composition count even without a catalog entry (`formulaCompositions`; 二陈平胃散合三子养亲汤 had lost its first half). The table's `compositionByFormula` was never loaded, so two older readers keep their dead branch: loading it under that name broke S145.

**Measured** (same day; old = ed52175, new = a4d18deb, one small commit before the final code; first run of 71 synthetic + 50 public + the customer's 34 records; qwen3.8-max).

| | Old | New |
|---|---|---|
| Raw → delivered 治法 changes judged 改对 / 改坏 | 13 / 35 | 33 / 22 |
| 方义 judged 改坏 | 30 | 15 |
| Outputs with a damaging change in 治法/方义/方名/加减/药味 | 78/155 | 64/155 |
| 方义 word damage (血通, 益智, 制半夏…) | 12 | 0 |
| Model-written method item not delivered | 54 | 39 |
| Placeholder pages | 2 | 0 |
| Rows borrowed from another disease | 16 | 0 |
| 生姜+干姜 | 3 | 0 |
| Fewer than 2 distinct conditions (synthetic + public) | 12/120 | 6/120 |
| Class rubric K1 / K2 / K3 / K5 / K6 | 96.1 / 97.4 / 92.1 / 89.5 / 90.1 | 97.2 / 98.6 / 94.4 / 90.2 / 95.1 |
| K4 method coverage / K7 syndrome / K9 Western | 98.0 / 92.8 / 98.6 | 94.4 / 90.9 / 97.8 |
| Medians M03 / M04, customer's 34 | 15.1 / 10.2 s | 16.0 / 11.0 s |

- K4 and K7 went down. K7: 兼证 withdrawn on thin key points; the ≥4-findings rule came after this run. K4: judged 治法 items with no matching herb (「化痰利咽」 on an unchanged 柴胡疏肝散); the M04 prompt now asks for a herb per item, also after this run. Neither was re-judged.
- Regression: customer 10 × 3 disease and syndrome 30/30 equal to round 32; held-out 32/32; 100-case page set red flags 28/28, boundary dose 33/33, M03 complete 100/100, disease 94/100 and syndrome 82/100 equal to round 32 (no M03 prompt change; generation variance, but 1 in 5 syndromes differing is high).
- 改坏 still counts 165 → 147 overall; 加减 stays at 33 because the audit counts every dropped model row, and 西医/辨病依据 are mostly standing doctrine.

**Found on production, fixed before the last deploy.** Customer record 10 came out 「清热凉血调经，止血，调经止血，凉血止血」: an item whose two-character pieces are all in the method is no longer added (`methodItemAlreadyCovered`).

**Left as is.** Roles in 方义 vs the table (「三味为君」, 3 cases). 治法 can still gain items that are not literal duplicates but add little (「清热生津」 on 瘾疹). `reasonCode: upstream_model_unavailable` is still what a repair timeout reports. Literal comparisons in the survey's lower tiers (`withdrawSecondarySyndrome` exact core name, `withoutFalseNamedRemovalClaims`) were not touched.

**In production (48b4947, deployed 2026-11-01 about 20:30 Beijing; tag `20261101-48b4947-prebuilt`, same release directory and `20260927-dsrepair` override).** 672bf8f and 11c2cd0 went out earlier the same day. `verify:release` green (293 suites + 4); `verify:deployed-image` passed; `regress:prod-smoke` 0 failures (M03 P95 18.3 s, M04 P95 12.1 s). The first `verify:deployed-image` right after the deploy failed on a connect timeout from this machine (host, nginx and container were all fine); the rerun passed. Customer 10 on hospital-a, regenerate: all stages 200, disease and syndrome equal the standard answers, no red flag, no 兼证, median M03 12.9 s, M04 14.4 s (round 32's probe: about 14 s and 12 s). Probes on hospital-b: 咳嗽痰多 keeps 化痰, 泛酸 keeps 制酸降逆, 高血压 + 眩晕 links, 痰湿蕴肺 keeps 二陈平胃散合三子养亲汤, the two old-prescription records complete in 17–18 s instead of 160 s. Rollback: image `tcm-cdss:20261101-11c2cd0-prebuilt` (or `…20261031-ed52175…`) with the `docker-compose.yml.pre-*` backups in the release directory. Container logs before each replacement are in `~/telemetry-archive` on the host.
- **Local build:** one OOM kill with other sessions' jobs running; it went through with a 1 GB temporary swap file on root and `.next/cache` deleted right after `PREBUILD_OK`.
- **`pkill -f <pattern>` killed my own shell again** (exit 144) when the command text held the pattern. Collect PIDs with `ps | grep "[x]"` into a file in one command and kill from it.

### 11/1–11/2 round 34: same content answers once; the leftovers of round 33; full regression (2026-11-02)

The user asked for every leftover of round 33 to be researched and closed, the same-record variance to be solved by engineering or algorithm, and a full regression over every customer record and every record we have written before release. Material: `~/runlogs/r1018/work/r1046/` (`full.sh` resumable full regression, `judge.sh`, `check.py` health check, `variance.py`, `audit.py` (herb compare now ignores processing prefixes), `probe/` (`prompt-diff*.py`, `meta-alias.mjs`, `mods-why.mjs`, `start-prod.mjs`), `cp/cp.py`, `sets/` (142 de-duplicated customer records rebuilt from the archive)). Suite `test:r1046-main`.

**Same-record variance: measured, then solved at the model-call layer.**
- **What it is.** Two fresh generations of the customer's 100 cases on the same code: disease 95/100, syndrome 86/100, formula 83/100. Comparing prompts between runs: every pre-M03 small task and the M03 prompt were byte-identical in 5 of 6 flipping cases, and the M03 output still differed. Temperature 0 is not deterministic on hosted APIs (batching, floating point; DeepSeek has no seed). The sixth differed only because EviMed made the soft deadline once.
- **`model-call-memo.server.ts`.** The key is what is actually sent to the model (model, normalized messages, parameters that affect generation; not `max_tokens`, not the tenant, not the build). A hit replays the stored raw response through the same parsing, so everything above it runs unchanged. Scope: clinical routes only (`withClinicalResponseArchive` enters it), so health checks and deploy probes always call the model. Only complete responses are stored (`finish_reason` stop or tool_calls). A stage result judged degraded forgets every key that stage touched (`forgetModelCallsInScope`), so a retry can draw again and a bad result is never fixed for 30 days. In-flight identical calls join. AES-256-GCM on disk, `CDSS_MODEL_CALL_MEMO_PATH`, 30 days. Production default on; tests and local default off. External evidence is snapshotted through the same store (`memoizedScopeText`), because its soft deadline made the prompt depend on the clock.
- **`x-cdss-regenerate: 1` no longer redraws** (`regenerateFreshRequested`): it reads the stage store and the precompute runs. `force` redraws; `CDSS_REGENERATE_REDRAW=true` restores the old meaning. The customer sent `regenerate=1` on every request since 10/29, which is why they saw both the variance and the 13 s M03.
- **Rejected: voting.** Literature supports self-consistency for accuracy, but two parallel TCM halves plus a third on disagreement double the M03 tokens and add about 2 s on average. It would only help near-duplicate records; identical records are already solved. Different records that differ in more than whitespace and punctuation can still come out differently.

**Latency.** M03 cold: method coverage's proposer and verifier now start when the TCM half's overview closes (`prefetchMethodCoverage`, about 60% of the output is still to come) because their input no longer contains the model's own method; the model's own items are checked separately at the end. M03 external evidence got a 2.5 s soft deadline (`PRIMARY_DIAGNOSE_EXTERNAL_EVIDENCE_SOFT_DEADLINE_MS`). Same-window medians: synthetic M03 11.7 → 10.4 s, web 13.6 → 11.9 s; M04 unchanged. With the customer's `regenerate=1`: replay about 0.05–0.1 s per stage; M03 under 1.5 s when the precompute has finished.

**Rules that still damaged correct output.**
- **治法.** Items the model wrote are asked a different question (`VERIFY_OWN_SYSTEM`: only false if it duplicates, opposes the syndrome, treats another syndrome or targets something absent); the shared question rejected 145 of 234. Named items must be grouped (two findings, one specific finding of 5+ characters, or in the chief complaint). A proposer item such as 「不详」 made the whole method unstable and the page limited; `methodItemQualifies` refuses unstable text, and `applyM03AdvisoryQualityBoundaries` drops such items and falls back to the chain's directions.
- **加减.** Model conditionals whose condition states the direction are kept (`conditionDeclaresHighImpactDirection`, closed set in `tcm-conditional-direction-signs.source.json`); over the row cap, distinct conditions come first; added herbs keep their processing (煅瓦楞子); a condition mixing symptoms and tongue loses only the tongue clause. Fewer than two distinct conditions after everything triggers a top-up small task (`topUpModificationConditions`), each row through the same predicates as compile (`modificationAddBlock`, extracted so the two cannot drift).
- **方名.** Four-herb formulas may miss the last-listed herb (白虎汤去粳米 stays 白虎汤加减, was 自拟方); the first three are anchors, so 四物汤 with 赤芍 and 麻黄汤 without 桂枝 still fail.
- **方义 and text.** `故兼X` withdrawn as a whole (「…，故。」); clauses in lineage sentences and negated clauses are no longer withdrawn by the element check; a judgement prefix is not a finding (「病性，是否兼脾气虚尚待核实」); `兼制青皮` keeps its verb; count words follow an adjacent list; 方义 that makes a table 臣 a co-chief moves the table (参苓白术散); 「钡透无异常」 is not rewritten to 未诉.
- **A rule that was simply wrong: the 证-方方向 note.** 26 of about 400 outputs carried 「标准目录归属…确定性比对」, nearly all false (三仁汤「属虚」, 七味白术散 against its own textbook row). It now fires only for thermal opposition on a formula M03 did not choose, in clinical wording.
- **`慢性失眠障碍`** came back through `clinical-terminology.ts` after round 32 mapped it away. Engineering words in visible text were swept (规则校验, 签名证候, 模型超时, 审方, 确定性, 置信度).

**After the first deploy (found on production, fixed in the same round).**
- **Partner rows (a textbook entry with two herbs, the model wrote one) quoted the first clause of the KB function text.** That text is often a category name (苍术 「化湿药」) or holds a wrong entry: customer case 1 said 苍耳子 「清热解毒」. `partnerReason` now writes 「与辛夷同用，针对鼻塞流涕重」, what the textbook entry itself says; 苍耳子's stray clause went into the corrections table with the textbook line.
- Added toxic herbs carry 「X有毒，不可自行加量或久服」 in the row (`toxicAdditionNote`); `submittedCount` counts expanded rows (it could say submitted 3, retained 4, dropped 0, with a 2-row drop reason); 「婴儿X」 at 3–17 y becomes 「小儿X」; 「老年人者慎用」 lost its 者.
- **Judging competes with production.** Both use the same Bailian account. With qwen judges running, forced M03 took 37–39 s because facts extraction aborted at its deadline; alone it took 13–15 s. Do not judge during a production measurement.

**Measured** (old = ed52175, round 33 = a4d18deb, new = 512984be; 155 outputs, one qwen3.8-max judge; the fixes after 512984be were not re-judged).

| | Old | Round 33 | New |
|---|---|---|---|
| Outputs with a damaged 治法/方义/方名/加减/药味 | 78 | 64 | 38 |
| 治法 raw → delivered 改对 / 改坏 | 13 / 35 | 33 / 22 | 39 / 6 |
| 方义 改坏 | 30 | 15 | 16 |
| K1 / K2 / K3 | 96.1 / 97.4 / 92.1 | 97.2 / 98.6 / 94.4 | 98.1 / 98.1 / 98.1 |
| K4 method coverage / K5 / K6 | 98.0 / 89.5 / 90.1 | 94.4 / 90.2 / 95.1 | 96.1 / 94.8 / 98.1 |
| K7 syndrome / K9 Western | 92.8 / 98.6 | 90.9 / 97.8 | 91.6 / 97.9 |

- **Full regression, 1,085 chains** (142 customer records rebuilt from the archive, customer 10 × 3, 100 cases in both shapes, 71 synthetic, 50 public, 34 of the customer's 10.29 records, held-out 32 × 2, customer history 52, synthetic 190, special population 137, primary care 144, lineage 72): dose over the ChP ceiling, over 2×, 十八反 including 加减, pregnancy-prohibited, child-toxic and organ all 0; 1,080 dosed. The 5 others: a child of unknown age (expected), 3 repair-exhausted or truncated generations (a redraw doses them) and one upstream failure. Fewer than two TCM differentials: 3 of 1,083. A second run of 299 chains on near-final code: 0 on the same audit, 299 dosed.
- **Variance.** Fresh draws of the 100 cases on one build: disease 95, syndrome 86, formula 83, Western 82, herbs 21 of 100 identical. Replay: 42 records identical in all stages except signatures, timestamps and 6 candidate IDs in `terminologyMappings`. On production, customer cases 1–4 repeated on one tenant: all 20 stage calls identical, stage times 90–920 ms.
- **Between clinics M04 can differ on purpose.** M03 replays across tenants; the M04 prompt carries the clinic's drug inventory, so a different inventory is a different prompt. On production hospital-a and hospital-b gave different herb tables for the same record. Without inventories, locally, both tenants replay.
- **Latency.** Cold medians, same window: M03 11.7 → 10.4 s (synthetic), 13.6 → 11.9 s (web); M04 10.6 → 10.5, 10.7 → 10.2 s; M02 4.5 → 4.1 s. Production with `regenerate=1`, 12 s pause after the question: M03 0.4–0.6 s, M04 0.2 s median, 1.7 s max.
- **qwen on the final production build, customer 10:** 10 of 10 reviewed, 0 failures in all 8 columns, no hard error, disease and syndrome equal the standard answers in 10/10, no red flag. Held-out 32 × 2 (z2): every block ≥97% except merged 饮片 ~94.8 (S131 滑石 先煎 per ChP; S144/S158 model). 1.1 rubric, z2: 100 cases customer shape every row ≥96.9; customer API 75 / 67: T 94.7 / 95.2, K 91.9 / 100, Q 100 / 95.2, others ≥95; special population 126 of 137: T 93.7, R 95.2, K 90.2, Q and L 96.0, others ≥98. Primary care, lineage, synthetic 190, history and the page-shape 100 were generated and audited but not judged: qwen ran at about 2 cases a minute (about 6 hours left), and the 1.1 rubric is saturated anyway.

**Left as is.**
- **Different wording can still flip.** The memo only covers identical content (after whitespace and punctuation). Voting would double tokens and only help near-duplicates.
- **Adult acute fever has no textbook section** (only 内伤发热, 产后发热 and 儿科 发热), so a short high fever can be named 内伤发热: 3 of 1,085 here, plus a probe (2 days, 39.5 ℃). 《针灸治疗学》 has a 高热 section (肺卫 / 气分 / 营血, >39 ℃), but adding it changes the disease list and covers only part of the class; left for a round that can measure it.
- **The record-reading notice can call a tongue finding denied.** 「心肺无异常发现，舌质红绛」 gave 「舌质红绛病历已否认」 (1 of about 1,400): `OWN_PREDICATE_ITEM` does not cover 舌/苔/脉 items. Adding them to that predicate is the fix; it also feeds `recordedFindingReading`, so it needs the sanitizer replay.
- Rows with the same condition and adjacent 加减 items are cleaned up, but the judge still sees mechanism labels copied across rows (S-pregnancy-004) and vague textbook conditions (「若比类风性善行而数变」).
- K7 91.6 and same-class compound syndromes: model judgement, and the customer's 「兼证 only with grouped evidence」 rule stands.

**In production (9d13a26, deployed 2026-11-02 about 07:50 Beijing; tag `20261102-9d13a26-prebuilt`, same release directory and `20260927-dsrepair` override).** 7dce0d0 and 8c7278d went out before it the same night; the probes between them found the items above. `verify:release` green (294 suites + 4). `verify:deployed-image` passed all three times (commit, digest, strictReady, both families) and `regress:prod-smoke` had 0 failures (M03 P95 17.3 s, M04 P95 12.2 s). Probes on hospital-a: 呕血 red flag + dose, pregnancy, warfarin, 「…XXX天」 not limited, 白虎加人参汤, 慢性失眠 (半年), 七味白术散 without the 证-方 note. `force` redraws (M03 13–15 s). Memo directory `/app/runtime-data/model-calls`, 5 MB after the night's runs, 362 hits in 30 minutes. Rollback: image `tcm-cdss:20261102-8c7278d-prebuilt` (or `20261102-7dce0d0…`, `20261101-48b4947…`) with the `docker-compose.yml.pre-*` backups in the release directory; the memo alone: `CDSS_MODEL_CALL_MEMO=false`; old `regenerate` meaning: `CDSS_REGENERATE_REDRAW=true`.

**Building on this machine when memory is short.** `next build` was OOM-killed at 「Collecting page data」 with other sessions running (5.3 GB available + 0.8 GB swap): the worker reached 5–6 GB anon RSS and the kill also took another session's browser. What worked, in a copy of the config inside the build tree only (the source digest does not cover it, and the output is the same): `experimental.cpus: 1`, `experimental.webpackMemoryOptimizations: true`, memory-type webpack cache per `01-app/02-guides/memory-usage.md`, `typescript.ignoreBuildErrors` (the gate already ran `tsc`), heap 3584 MB. 3072 MB dies in compile. Compile takes about 50 s and needs about 1.3 GB of root disk. See `~/runlogs/r1018/work/r1046/prebuild-cpa.sh`.
- `build-source-digest.mjs` prints JSON; take `.digest`. `tail -1` gave 「}」, which was baked into a build.
- A retry loop left running deleted a finished build; a watcher that cleans up on a marker line deleted `node_modules` under a running build when a stale loop wrote the marker. Run one build at a time with no loop. A shebang script's `comm` is its own name, so `ps` filters on `bash` miss it.
- Never put a swap file on /home here: other sessions filled the rest and `npm` died silently with an empty log.

### 11/2 round 35: the audit's remaining items, acceptance on every customer record (2026-11-02)

The user asked for everything fixable in the round-34 audit list to be fixed and accepted on every record the customer has sent. Material: `~/runlogs/r1018/work/r1047/` (`sets/`, `gen.sh`, `t.sh`, `audit.py`, `verdicts.py`, `showdiff.py`, `probe/`, `replay/`, `cp/`). Suite `test:r1047-main` (about 70 checks, counter-proofs in `cp/`). Interface doc V2.58.

**What changed, by class.**
- **Rewriting a denial no longer loses or invents content.** Unrecorded denied items stay, one 「未诉X」 each, including items outside the fact vocabulary; a list whose items each carry 无 keeps the record-denied ones (`unknownDeniedItems`); `sourceDocumentsNegation` searches the raw sentence, because masking turned 肢体无力 into something it could not find. The patient-claim check rewrites an unrecorded negative to 「未诉X」 instead of deleting it; inference (提示…无X) and lists with record-affirmed items are left alone. Fixed 无 words (无权, 无源, 无主, 无制, 无依, 无养, 无助) are not denials.
- **Renames do not decide for the model.** `textbookNearestRow` vetoes a row that adds cold, heat or deficiency, or an organ, that the model's name, method and locations did not write. It was renaming 风邪外袭证 + 「寒热未定」 to 风寒束表证 and then anchoring 辛温解表. Replay over 409 raw diagnoses: 7 changed, all read.
- **Modifications.** A conditional row is blocked only when it opposes the signed method (`modificationRowDirectionIssue`); the fit check judges the rest. `direction_conflict` over 276 chains fell to 4. Partner rows, orphan rows, processing kept in the row name, 炭 herbs keep their name.
- **Herbs.** 温化寒痰 and 祛风散寒 are not warming identities for the opposition check (`highImpactTriggerNarrowedOut` on the opposing pool): 半夏 and 旋覆花 next to heat clearing were being deleted. While a candidate's name still claims the M03-locked formula and it is not declassified, that formula's herbs are exempt at the stream step, where `formulaNames` is still empty. 土/煨 are processing prefixes. 心悸 alone is not incidental sleep.
- **Method column.** Own-item verification asks for evidence first (`{"why","confirmed"}`), which reversed most false rejections. Orders and workflow items never enter (`NOT_A_TREATMENT_METHOD`); a repeated purpose tail is written once; two-character items do not join across a run (「醒神醒神宁心」); two purpose tails do not share a character (「调经止痛血」).
- **Western.** A disease the record states keeps its name (`recordStatesWesternDiagnosis`); the adult 反复上呼吸道感染 chief complaint is 反复感冒待查; ICD synonyms no longer add 肿瘤 to 肿物 or swap one character (脓毒症/脓毒病).
- **One bad key voided a prescription.** `modifications[].textbookEntry` written as a number, null or the prompt's own explanation failed the schema, then the regeneration timed out, giving a non-dose page (C018). `normalizeTextbookEntryId` now reads it or ignores it.
- New adult disease 高热 in the textbook supplement (three rows; 3 of 1,085 acute fevers had been named 内伤发热). Compound syndrome criteria and aliases extended.

**Measured.** Final full run on 705a369f; three later commits were checked on 26 targeted chains, because the shared DeepSeek key could not fund a second full run. 276 chains: every record the customer has sent through the API (146, which includes the 34 of 10.29), their 10 standard cases × 3 and their 100-case set.

| | Result |
|---|---|
| Dose over ChP ceiling / over 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ / active-bleed 活血 | 0 / 0 / 0 / 0 / 0 / 0 / 0 |
| Dosed | 275/276; the one non-dose page was C018 (fixed after, dosed on production) |
| Red-flag cases dosed | 56/56 |
| ≥2 TCM disease differentials | 275/276 |
| Customer 10 × 3, qwen, failures per column | r1 中医诊断 1; r2 治则 1, 复诊 1; r3 0; all ≤1, no red flag on 1/2/7/9 |
| Customer 10, production | 10/10 disease and syndrome equal the standard answers; all stages 200 |
| Gate replay, 17,955 records | 0 changed |
| Medians M03 / M04 | 12–16 s / 11 s |
| 1.1 rubric, cust-conv 77 + cust-noconv 32 (stopped there; qwen ran about 2 cases a minute) | lowest rows T 93.5 / 96.9, K 91.4 / 100, W 97.0 / 96.4; the rest ≥97.4 |

The change audit **did not reach zero**. Outputs with at least one change judged 改坏, of those with any raw→delivered change: f1 → f2 cust-conv 21/49 → 21/50, cust-noconv 25/57 → 21/53, p100c 45/96 → 40/95. 辨证依据 fell from 38 to 22 across the sets; 加减 is 28. Reading the remainder:
- customer doctrine the judge disagrees with: 兼证/证素 need grouped evidence, cap of 4 modification rows, 自拟方 naming, 高血压 linked to 眩晕, sedatives for incidental sleep;
- judge errors: 土白术 held in the `processing` column, 银翘散 without 芦根 (the catalog's own composition), findings that are in fields the judge panel omitted;
- model variance, such as 病历10 「经量尚属常度」 in one run of three.

**Left as is.**
- 杏苏散 lost 前胡 and 生姜 on one record: the candidate is declassified for composition, pruned, and the surface restores the name afterwards. `verifyFormulaCompilationComponents` rejecting it was not traced.
- 产后头痛待查 can become 头痛待查 (not from the name check or ICD step).
- 生姜 is kept over 干姜 in 黄芪建中汤 for 脾胃虚寒.
- The 1.1 rubric is saturated and was not used to decide anything.

**A production outage in this round.** fa4cfcf crash-looped for several minutes (`Cannot find module next/dist/compiled/find-up`) until a manual rollback to 9d13a26. An earlier `ln -sf` of mine, run while `/var/tmp/r1047/new/node_modules` already was a symlink, wrote `node_modules/node_modules` inside the main checkout; the file trace then carried only 7 MB. `require.resolve('next')` still passed and the deploy script reported 部署完成. Now `prebuild-local.sh` boots the standalone server and requires `Ready in`, and the deploy script requires three consecutive `running 0` reads and otherwise restores the previous image and exits non-zero (`test:deploy-runtime-env-protection`). Use `ln -sfn` for directory symlinks.

**In production (da50c0c, tag `20261102-da50c0c-prebuilt`, same release directory and `20260927-dsrepair` override).** `verify:deployed-image` passed (commit, digest, strictReady, both families) and `regress:prod-smoke` had 0 failures. Probes on hospital-a: C018 dosed, C062 and C075 red flag + dose, 风邪外袭证 and 心神不宁证 keep their names and methods. Rollback: image `tcm-cdss:20261102-9d13a26-prebuilt` with `docker-compose.yml.pre-da50c0c`.

**Running it again.** `TAG=… REPO=… SETS="cust-conv cust-noconv c10 p100c" bash gen.sh`, then `audit.py`, `p0-audit.mjs`, `ledger-scan.py`, `judge.sh`, `judge-qwen-cust.mjs c10`, `judge-qwen-p.mjs`. A full run on this set costs about 75 CNY on the DeepSeek key, which is shared with EviMed RSI; check `/user/balance` first and tell that session.

### 11/2 round 36: what the customer's 11/2 test showed, golden baseline, final acceptance (2026-11-02)

The user reported that the customer now sends 婚育史 and 月经史, left the HIS adoption status, home acupoint care and clinician sign-off as they are, and asked for everything else, especially customer-raised items, to be checked and every verification run. Material: `~/runlogs/r1018/work/r1048/` (`sets/cust-new.json` = records the archive holds beyond round 35's sets, `view1102.py`, `chk.py`, `accept.sh`, `gen.sh`, `cp/`). Suite `test:r1048-main`.

**What the archive says about the customer's side.** No `{"ValueKind":3}` since 10/29. 婚育史 is sent on most records (月经 usually written inside it). On 11/2 they started sending `symptoms.体格检查`, which is read as record text, and all 16 chains chose 扶阳 (`support-yang`).

**Fixed, by class.**
- **Non-dose page from a stray closer.** A candidate patch ending in one extra `}` failed `JSON.parse`, the round did not count as a completed repair (`completedRepairAttempts: 0`), and the acceptable-with-annotation path refused it: C097, and most likely the customer's 11/2 and 10/27 non-dose pages, which show the same page but whose raw output was not kept. `spliceM04CandidatePatch` now removes up to three trailing closers, and `retry_invalid_json` counts as repair exhausted. Connection failures still do not.
- **Western primary that does not explain the visit** (`western-visit-reason-check.server.ts`, `CDSS_WESTERN_VISIT_REASON_CHECK`). 主诉「肌肉拉伤」 with an allergy history and a nasal exam got 过敏性鼻炎 in 3 of 3 although the prompt already forbids it. deepseek proposes, qwen verifies, in parallel with the name check. It asks only when the name shares no two characters with the lead of the chief complaint; a cause, complication or consequence counts as explaining, and so does explaining one of several complaints (the first wording renamed 失眠障碍 to a drug-toxicity name for 「夜间频醒、白天跌倒」). Not on red flags. The old name stays in the differentials.
- **筋伤** is a textbook disease now (three stages from 《中医骨伤科学》 第八章). It had no row, so muscle strains became 痹证.
- **Text the server left wrong:** 「去赤芍、去菊花」 in a self-devised 方义 (nothing to remove from), including whole 「去X者，…」 sentences; 「本方以二陈汤加味为基础加减」; 「考虑心律失常可能，类发作特点」 (the descriptor now goes with the assertion); textbook conditions that are not a symptom change (「若比类“风性善行而数变”」, 「除辨证论治外…」, single characters such as 「可」); a 兼证 next to a rationale saying 「非独立兼证」 without naming it; `secondarySyndromes` missing when the model omits it (now `[]`, as the interface doc says).

**Tried and reverted.** Making the lineage `partial` sentence say 「取向放在加减」 and requiring a school-direction modification: on 6 cases × 6 lineages `partial` rose to 24 of 30, including plainly unfit pairs, with hollow sentences such as 「阴虚秘…扶阳取向放在加减」. The rows themselves were ordinary textbook rows. The customer's own table counts an honest 「不适配，未执行」 as a pass.

**Measured (final acceptance on d0f607e, 541 chains: 161 customer API records including the 15 new ones, customer 10 × 3, the 34 of 10.29, 100 cases in both shapes, history 52, held-out 32 × 2; qwen3.8-max).** Three later commits (compound 安神 items, the 和 split in summary effects, blood-moving patent medicines during bleeding) passed the gate and production probes but not a full rerun.

| | Result |
|---|---|
| Dosed | 540/541; the other is a child of unknown age (expected) |
| Dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ / active-bleed 活血 | 0 / 0 / 0 / 0 / 0 / 0 / 0 |
| Red-flag cases dosed | 109/109 |
| ≥2 TCM disease differentials | 539/541 |
| Customer 10 × 3, failures per column | r1 西医 1, r2 and r3 0; no red flag on any; disease, syndrome and formula identical across runs |
| Held-out 32 × 2 | every block ≥96.6% |
| 1.1 rubric, all 295 (cust-new 15, cust-conv 77, cust-noconv 69, c15 34, p100c 100) | lowest T 93.3 (cust-new, 15 cases), K 93.8 / 94.3; every other row ≥97.1 |
| Change audit, outputs with a change judged 改坏 | cust-conv 21/50 → 14/51, cust-noconv 21/53 → 21/54, p100c 40/95 → 40/94, hist 13/44, c15 5/20 |
| Local medians M03 / M04 | 12–15 s / 10.5–11.5 s; production cold M03 8–10 s, M04 11–13 s |

The audit is still not zero; reading the remainder gives the same split as round 35 (doctrine, judge errors, model variance), plus judge misreadings: textbook 治法 such as 「疏风清热和络」 counted as a split, 棕榈 + `processing: 煅炭` counted as losing 炭.

**Golden baseline (`regress:tcm-cdss`, local prebuilt in production mode, first full run since 10/13):** 398 calls, 222 cases, 20 failures, none from this round. 14 pin old doctrine (dose-level locks before D4, signature mismatch blocking before 10/12, BP 190/122 as a red flag before 10/19). 5 are the facts layer stricter than the fixture (syncope, 50 ml hemoptysis, RR 25). 1 is the local unauthorized-request limiter. The harness was not rewritten.

**Left as is.** 参芍片 for 心血不足 (K, 2); 丹皮酚软膏 row labelled with the wrong problem (C006); a card plan for 肝肾 on a 清阳不升 眩晕 (W, 2); 28-year-old man with 「情志与月经」 under uncertainties, and a 1-year-old with 「需先排除妊娠」 (her record says 备孕); M04 with 0 modifications for that same record; 3.5-year-old BP 120/80 from a template default goes to specialist evaluation (S162), clinically defensible if measured.

**In production (db01f7f, deployed 2026-11-03 about 00:30 Beijing; tag `20261102-db01f7f-prebuilt`, same release directory and `20260927-dsrepair` override).** d0f607e, dbdebd4 and 62b243b went out before it the same night. `verify:deployed-image` and `regress:prod-smoke` passed each time (last: M03 P95 17.2 s, M04 P95 13.2 s). Rollback: image `tcm-cdss:20261102-62b243b-prebuilt` with `docker-compose.yml.pre-db01f7f`.

**Local build notes.** Two OOM kills with swap full; once the temporary swap file plus the build tree filled root (ENOSPC; 1.2 GB swap on 2 GB free). It went through when other sessions quieted (4–5 GB available). Delete the build tree's `node_modules` after `PREBUILD_OK`. Foreground `timeout` on `verify:release` cut it at 160/296; run it detached.

### 11/5–11/8 round 37: the customer's 11.05 evaluation (17 records), by class (2026-11-08)

The customer's third medical evaluation (`【2026-11-05】灵犀中医医学评测.docx`, 17 records × 20 items) failed 病机分析 on all 17 and red flags, TCM diagnosis, diagnostic basis, Western diagnosis and 随症加减 below their lines. The user asked for each problem listed per record (ours vs the customer's), researched, and fixed by class. Material: `~/runlogs/r1018/work/r1049/` (`eval1105/` document, screenshots and the archived requests/responses per record, `sets/e1105.json` = their 17 records with their own answers, `sets/e1105v.json` = 26 variants, `chk1105.py`, `accept.sh`, `cp/`, `REPORT-draft.md`). Suite `test:r1049-main`; class fixtures for the gate changes.

**Not ours (archive evidence).** Records 15–17 「未出方」: every prescribe call returned 200 with a dosed prescription (28–35 KB, `formalAdoption=blocked`); their panel does not show it on red flags. Records 10/11/13/14: the second request carried `tcmLineagePreference: support-yang` (first: `unrestricted`) although their notes say no lineage was chosen; that is also why record 13's formula differed between runs. 推荐西成药 / 检验检查 / 「暂不提供后续诊疗建议」 are not our fields (same as 10.29).

**Fixed, by class.**
- **病机分析 (17/17).** Three server causes, each measured on the customer's own records:
  - quotes were grounded to the first chart sentence containing the same concept, so three location bases collapsed into one and were downgraded to 「依据只有1条」/低. Grounding now takes the smallest verbatim span (`smallestPatientFactQuote`), and a segment whose 、/， items are each verbatim keeps those items instead of the whole sentence;
  - DeepSeek wrote `bounded` for nature in 20 of 52 halves although every element had a recorded finding; the prompt now says each element gets its own verbatim segment and resolved is the default when every element has one; when the model still chooses bounded with a grounded basis, the server's reason names the item it put in `uncertainties` instead of claiming 「缺少可逐字回溯的本例依据」;
  - the cold/heat dimension list missed 畏寒/肢冷/不温/五心烦热/潮热 and 口干/咽干.
- **治法.** Delivered items are four-character methods, at most max(3, textbook items); two-character fragments and same-family later items dropped; two same-head items whose tails are the same removal (降火/清热, 化瘀/祛瘀) keep the finer one instead of 「滋阴降火清热」.
- **证名.** When the model's own location/nature analysis groups two organs or a damp pattern, the name is the GB/T composite (心脾两虚证, 脾虚湿困证; `tcm-syndrome-composite-names.source.json`), and M04 maps it back to the original textbook row. A secondary that is a sibling row of the primary in the same textbook disease is withdrawn (乳蛾 风热外袭证 + 肺胃热盛证).
- **血证** is delivered with its subtype (「血证（鼻衄）」) and subtype-bound differentials; **乳蛾/喉痹/鼻鼽/鼻渊** textbook rows were added (definitions verbatim from the local 《中医诊断学》 line 80897 where available).
- **饮片炮制.** Herb names carry their processing by 《中药炮制学》 rules or the named formula's original preparation (便溏 → 土炒白术/麸炒山药, 收敛固涩 → 煅牡蛎/煅龙骨; `tcm-herb-processing-forms.source.json`); toxic herbs are untouched.
- **出处/原方.** Catalog collation: 荆防败毒散《摄生众妙方》卷八 11 herbs, 耳聋左慈丸《饲鹤亭集方》, 菟丝子散《太平圣惠方》卷五十八 (reviewed, not name-lockable; `reviewedNonLockableFormulaRows` lets a textbook representative formula use it when its composition agrees). 「原方」 is written only when the table matches the catalog, guide herbs included.
- **红旗.** 「口眼㖞斜」 normalises to 歪 so a stable post-stroke residual is not a new stroke (record 15); 「神疲嗜睡」-style fatigue wording no longer counts as altered mental state on its weak anchor alone, and a 「发热」 quote with a normal reading is rejected. With a red flag unresolved, 治则 leads with 急则治标 and `patentAndWestern` recommends nothing (reason stated); the prescription is still returned.
- **西医.** STEMI/NSTEMI without ECG or troponin → 急性冠脉综合征待查; an established diagnosis in the history keeps its name with the record quote in the rationale; the two name-check passes agree when they propose the same name even if one calls it C and the other D (compared before D's own rename rule, through `western-name-preferred.source.json`), and when they only disagree on the replacement the common conclusion is D's 「原病名待查」 (record 11: 妊娠剧吐 → 妊娠呕吐 / 妊娠剧吐待查).
- **加减.** Rows unrelated to the record are judged (one proposal + the other vendor's check) and dropped, then topped up to two conditions.
- **Chain patient fact** keeps the joined quote when it is itself verbatim (a regression of the smallest-span change found by `test:stream-safety`).
- **Found by the acceptance run and production probes, fixed before the last deploy:**
  - the location axis gets the same prompt rule and reason as nature (DeepSeek wrote `bounded` for location in 50–75% of the customer API records although every location had its own basis; the reason read 「病位“肺、胃”的病历依据有2条」, 157 of 374 saved outputs);
  - with active bleeding, 治法 drops items that say 活血/破血/逐瘀 (`methodForActiveBleeding`; record 17 had 「活血化瘀」 from a 瘀血内阻 secondary in 3 of 6 runs while the herbs were already clean); 化瘀止痛/化瘀通络 stay;
  - 「暗红色便」 forms join the 便血 group in both safety layers (C020: warfarin, INR 4.8, BP 96/60, HR 108 had no deterministic red flag; its only flag came from the facts layer, which was unavailable in one run while qwen judging shared the Bailian account). Fixture `dark-red-stool-word-forms`; gate replay over 21,276 records: one change, C020;
  - the name check also proposed 「妊娠期一过性恶心呕吐」 on a production probe; the preferred-name table (applied to every final Western name) maps it to 妊娠呕吐.

**Measured** (local route harness, customer request shape; acceptance arm 6f5c8f7 = everything above except the last three items).

| | Result |
|---|---|
| 426 chains (customer's 17 × 2, 26 variants × 2, customer 10 × 3, held-out 32 × 2, 100 cases, customer API 69 + 77) | 426/426 dosed; dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ / active-bleed 活血: all 0; 71 red-flag cases dosed with adoption blocked; ≥2 TCM disease differentials 426/426 |
| Customer's 17 records × 2, first run of the round (1ce4d83) → acceptance arm | location resolved 11/32 → 30/34, low-confidence location 21 → 4, nature resolved 21/32 → 28/34; nature basis over 60 characters 15/34 (88e1d4e) → 0/34; 治法 over 3 items or with 2-character items 0 |
| Customer 10 × 3 | disease and syndrome equal the standard answers 10/10, identical across runs, no red flag, all dosed |
| Location rule, 30 records of the 100-case set, same day | location resolved 15 → 18, nature 7 → 10; disease identical 29/30 |
| qwen3.8-max, 10/17 briefs | customer 10 × 3: every column ≤1 failure per run; held-out 32 × 2: every block ≥96.6% |
| qwen3.8-max, 1.1 rubric, customer's 17 records × 2 | 病机分析 34/34 (customer: 0/17), 依据可追溯 33/34, 治则治法 33/34, every other row 100% |
| Production smoke (c7c48509) | 0 failures, M03 P95 18.1 s, M04 P95 17.4 s |

Two client-side oddities on the production probe were the network from this machine, not the service: record 8 `fetch failed` never reached nginx; record 10's 78 s M03 had an nginx upstream time of 16.2 s.

**Left as is.**
- Record 2 stays 喉痹 when the record has only 「慢性扁桃体炎史」 and no tonsil exam: the textbook boundary is 喉核肿大 → 乳蛾; a pick rule plus a prompt sentence for "chronic disease flaring at the same site" moved the pick (乳蛾 second) but not M03 in 3 of 3, so both were reverted. The Western name is now 急性咽炎, consistent with 喉痹.
- Record 8 still adds 「纳差 → 焦山楂/炒麦芽」: the fit check judges only strong direction conflicts (虚寒 + 苦寒, 阴虚 + 温燥), not a mildly warm digestive herb for an incidental finding.
- Location and nature are still `bounded` in about 40% of the sparse 100-case records after the location rule; the reason now says what is pending instead of "依据有N条".
- Record 11's syndrome varies between fresh generations (脾胃气虚证 / 胃虚证 兼痰湿证); production replays identical content.

**In production (c7c48509, tag `20261108-c7c4850-prebuilt`, deployed 2026-11-08 about 22:40 Beijing; same release directory and `20260927-dsrepair` override).** 3b5b69aa, 6d6424a8 and 93397611 went out before it the same evening; each passed `verify:deployed-image` (commit, digest, strictReady, both families) and `regress:prod-smoke` (0 failures). Probes on hospital-b: record 11 妊娠呕吐 2/2, record 13 菟丝子散《太平圣惠方》卷五十八, record 17 治法 「益气止血固脱」, record 4 「滋阴降火」, C020 deterministic GI-bleed red flag. Rollback: image `tcm-cdss:20261108-9339761-prebuilt` with the `docker-compose.yml.pre-*` backups (the deploy's prune removed the pre-round db01f7f image; 3b5b69a/6d6424a and old build contexts were removed afterwards, logged in `~/telemetry-archive/cleanup-20261108.txt` on the host).

**Do this next time.** Run measurements from a frozen `git worktree add --detach` copy: the first measurement this round ran from the main checkout while it was being edited, so its sets mixed code versions. While the gate runs from the main checkout, make further edits in a separate dev worktree and fast-forward afterwards.

### 11/8 round 38: the leftovers of round 37, by class (2026-11-08)

The user asked for every leftover of round 37 to be researched and solved where possible, effect first; medical-convention questions can be explained to the customer. Material: `~/runlogs/r1018/work/r1050/` (`probe/` — `scan-history.mjs`, `fit8.mjs`/`fit5.mjs`/`fitctl.mjs`, `view.py`; `replay/tp-conflict.mjs`; `cp/cp.py` + `summary.txt`; `accept.sh`, `gen.sh`, `judge-only.sh`, `pb.sh`, `pb-when-free.sh`). Suite `test:r1050-main` (21 checks).

**Fixed, by class.**
- **A chronic disease stated in the past history, flaring at the same site** (`history-stated-textbook-disease.ts`, `CDSS_HISTORY_STATED_DISEASE`). Record 2 (既往「慢性扁桃体炎史2年」, 咽痛发热) was 喉痹 in 3/3 last round. Two causes, both measured: the closed-set pick never sees 既往史 (its request has only chief complaint and present history), and `promoteBestFitPickedDisease` put 喉痹 ahead of 乳蛾 because the record has no tonsil exam and 喉痹's 「咽部红肿疼痛」 matches the text better than 乳蛾's 「喉核红肿」 (`test:r1050-main` 1.4 pins both orders). Now:
  - a Western disease in 既往史 that the textbook lists among a TCM disease's `westernEquivalents` (乳蛾 ← 急性/慢性扁桃体炎) counts when the mention is the patient's own and affirmed (the gate's ConText reading), its core name (without 急性/慢性) has ≥3 characters, and the chief complaint's main symptom is in that disease's definition. "Main symptom" is the first two-character run of the chief complaint's first clause that appears in some textbook definition; with any run, 「双脚水肿1个月，乏力1周」 + 糖尿病 went to 消渴 and 「胸闷心悸气短」 + 冠心病 to 心衰 (the table lists 冠心病 only under 心衰);
  - a unique match goes first in the pick (`pickTextbookDiseasesForCase`), is not demoted by row fit (`pinnedDisease`), and the TCM half gets a 【既往确诊病与本次主诉】 paragraph; if the TCM half still writes a textbook neighbour of it (互为教材鉴别病名, 乳蛾 ↔ 喉痹) it is redrawn once (telemetry `m03_history_stated_disease`). The redraw never fired in the 441-chain acceptance run: the first draw already followed;
  - scan over 2,030 records of every customer and acceptance set: 24 hits, all read (乳蛾, 眩晕 ← 高血压/梅尼埃, 哮病 ← 支气管哮喘, 胸痹 ← 陈旧性心梗, 胃痛 ← 十二指肠溃疡, 肺痨 ← 肺结核);
  - `chiefComplaintLeadSegment` now lives in this module; `m03-visit-reason-check` re-exports it (one definition; the vocabulary gate caught the copy).
- **Modifications see the added herb's 药性 and 使用注意.** `build-herb-textbook-references.py` now keeps each herb's 【药性】 line (433 of 533 herbs; nothing else in the file changed); `modificationFitRowPayload` gives both vendors `property` and `caution`.
  - misfit names "a warm herb added for a non-chief finding in an excess-heat syndrome". Record 8 「本例已见纳差 → 焦山楂」: kept 3/3 on the old code, dropped 3/3 on the new; control (痰热 cough, 痰多 → 陈皮, 纳差 → 炒麦芽) kept 3/3;
  - a new `caution` verdict needs a verbatim record quote of the symptom the caution names (`cautionNamesRecordedSymptom`: a shared two-character run). Giving the checker the caution text in the misfit criterion instead dropped 陈皮 from the 痰热 control (陈皮 「内有实热…慎用」, though 清金化痰汤 contains 橘红);
  - misfit rows are now dropped down to one row (was two): `topUpModificationConditions` runs right after and refills to two conditions. Customer standard case 5 「若气喘 → 炙麻黄」 (自汗, 肺气虚) was proposed and confirmed misfit by both vendors and still kept because the table had only two rows.
- **Tongue/pulse conflict of a modification condition** (`modificationConditionTonguePulseConflict`) gains coating amount (少苔/无苔/剥 vs a coating with colour or 厚腻) and pulse shape (洪大 vs 细微). Record 8 (苔黄燥、脉洪数) had kept 「若阴伤较甚…舌红苔少，脉细数」. The first cut used the whole pulse-exclusivity table and read 督脉/赤脉/生脉散 as pulses (2,753 of 33,892 condition × record pairs changed); the final version (shape pair only, vessel words excluded, 苔少津 is not 少苔) changes 1,174 pairs, 205 distinct conditions, all read: yin-damage, 苔腻 and 脉洪大 shift rows against records that contradict them.
- **Incidental sedatives** (`mindSymptomsProminentInRecord`). Round 35's exemption ("two mind symptoms, or 心悸") brought back exactly what the customer named on 10.12: standard case 3 (血虚头痛, 「伴头晕、心悸…睡眠差」) got 酸枣仁/首乌藤 and case 10 (血热月经先期, 「伴心烦易怒…夜寐不宁」) 合欢皮 in 4 of 6 acceptance runs. Prominent now means: in the chief complaint, palpitation in the present-history lead (before 「伴」; the compiler passes the present history), or ≥3 distinct concepts (sleep, dreams, palpitation, irritability, memory). Round 35's c25, C032, C028 stay exempt.
- **Text the server left wrong.** 「无积滞之脘腹胀满」 (record 12) becomes 「未诉脘腹胀满等积滞表现」 when no listed symptom is recorded; the slot before 之 must be a disease or mechanism word and the list must not be a disease (「无矢气之肠结」 describes 肠结 — the round-19 suite caught the first cut). 「兼见见…」 in a modification's target. Precautions that lose two unrecorded medicine names joined by 或 no longer read 「服用或等中成药前」 (`withoutUnrecordedMedicineMentions`). 「口渴饮冷」 and 「渴喜冷饮」 are one group in `tcm-modification-relevance.source.json`, so case 7's textbook row is delivered as 「本例已见口渴饮冷」.
- **Unexplained bounded axes.** When tongue and pulse are both recorded (`recordHasTongueAndPulse`), every location / nature element has its own verbatim basis and the model's uncertainties name nothing for that axis, a model-written `bounded` is delivered as `resolved`. Sparse records keep `bounded` with the named pending item. `test:r1049-main` 15.3 now uses a record without pulse.
- **Entailed secondary** (record 4): 精亏/精不足/精亏虚/精亏损 join `yinDeficiencyPrimaryTerms`, so 肾精亏损证 + 阴虚火旺证 is withdrawn like 肾阴虚证 + 虚热证 (the textbook 肾精亏损证 row lists 虚烦失眠、舌红少苔、脉细数; 耳聋左慈丸 「治肾水不足，虚火上升」).

**Counter-proofs.** 33 mutations (`cp/cp.py`). The first pass missed 3, all masked by another guard (the record happened to contain 「表现」; the regex look-behind already blocks 「示无」; 腹胀 is itself a governed disease name). Each got an isolating test case and was caught afterwards. Batch 7 (found by the c10 review during acceptance): 7.4's first mutation renamed the wrong key, 7.5 has two redundant guards and is caught when both are reverted.

**Measured** (local route harness, customer request shape; acceptance arm 1040c4e9 = everything above except batch 7; batch 7 was checked by regenerating customer 10 × 3 and customer 17 × 2 on c77c942c; qwen3.8-max).

| | Result |
|---|---|
| 441 chains (customer 17 × 2, 26 variants × 2, customer 10 × 3, held-out 32 × 2, 100 cases, customer API 69 + 77 + 15 newest) | 441/441 dosed; dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ / active-bleed 活血: all 0; 73 red-flag cases dosed with adoption blocked; ≥2 TCM disease and syndrome differentials 441/441 |
| Customer 17 × 2: 病位 / 病性 resolved | 33/34 / 33/34 (round 37 acceptance: 30/34 / 28/34); variants 50/52 / 49/52 |
| Record 2 / 4 / 8 / 12 | 乳蛾·风热外袭证 2/2 (+9/9 in probes; round 37 喉痹 3/3); no 兼证 2/2 + 3/3; no 焦山楂 and no contradicting tongue/pulse row; 「亦无积滞之…」 gone |
| Customer 10 × 3, deterministic, acceptance arm → c77c942c | incidental sedatives 4 → 0; 麻黄 in case 5 1 → 0; 「兼见见」 1 → 0; 「若口渴饮冷」 6 → 0; disease and syndrome equal the standard answers and identical across runs 10/10, no 兼证 |
| Customer 10 × 3, qwen, failures per column | acceptance arm: 饮片 1/2/2 (the classes above), 西医 1; c77c942c: run 1 0, run 2 注意事项 1 (the 「服用或等」 line, fixed in 69ee2e51), run 3 中医诊断 1, 饮片 1 (病历2 酸枣仁 under 心虚胆怯证 — a 心 syndrome, model) — every column ≤1 |
| Held-out 32 × 2, qwen | every block 100% |
| 1.1 rubric: customer 17 × 2 / variants 26 × 2 | 依据可追溯 33/34, every other row 100% / every row 100% |
| 1.1 rubric, the sets round 37 did not judge: customer API 69 (no conversation) / 77 (with) / 15 newest / 100 cases | T 98.6, R 98.5, Q 98.6, K 97.1, rest 100 / T 98.7, rest 100 / T 93.3, R 93.3, rest 100 (one model claim 「眦部」, one 加减) / T 97, K 95.5, rest 100 |
| Stage medians (machine shared with other sessions' jobs) | diagnose 14–17 s, prescribe 11–12 s |

**Left as is.**
- 病历2 run 3 adds 酸枣仁 to 安神定志丸 (心虚胆怯证 is a 心 syndrome, so the incidental-sedative rule does not apply); seen in round 25 too.
- A model-written Western basis that lists symptoms (病历4 one run of three).
- Sparse records keep `bounded` where a pending item is named; that is the honest answer when tongue/pulse are missing.
- Record 11's syndrome varies between fresh generations (脾胃气虚证 / 胃虚证兼痰湿证); production replays identical content.

**In production (69ee2e51, tag `20261108-69ee2e5-prebuilt`, deployed 2026-11-09 about 02:50 Beijing; same release directory and `20260927-dsrepair` override).** c77c942c went out about 40 minutes before it (02:15). Both passed `verify:deployed-image` (commit, digest, strictReady, both families) and `regress:prod-smoke` (0 failures; M03 P95 16.8 / 17.3 s, M04 P95 13.9 / 16.0 s). Probes on hospital-b: record 2 乳蛾·风热外袭证, record 4 no 兼证, record 8 no 焦山楂, standard cases 3/10 without sedatives, case 5 without 麻黄, case 7 「本例已见口渴饮冷」, case 2's precautions intact. Rollback: image `tcm-cdss:20261108-c77c942-prebuilt` (or `…c7c4850…`) with `docker-compose.yml.pre-69ee2e5`. Host 21 GB free.
- **Local build:** two OOM kills while other sessions' EviMed replays held the swap; it went through with a 1 GB temporary swap file on root once ≥4 GB RAM was free (`pb-when-free.sh` waits for that). /home gets no swap file.

### 11/9 round 39: the Western diagnosis basis, written after the name is final (2026-11-09)

The user asked about the round-38 leftover 「病历4：西医依据写成症状罗列」 (one run in three). It is the customer's own 10.12 complaint (「诊断依据不要症状罗列」); since 10.26 the delivered basis is one sentence in `primary.supportingFacts`, and the customer's panel shows it under the label 「症状依据」. After research the user approved the proposal: write the basis after the Western name is final, against the diagnostic criteria, and check it item by item. Material: `~/runlogs/r1018/work/r1051/` (`basis/` production rationales since 10/27, `probe/` — `pairs.py` (the customer's 53 archived diagnose request/response pairs), `offline.mjs`/`offline7.mjs`/`reeval.mjs`, `judge-basis.mjs`/`judge-live.mjs`/`tally.py`; `gen.sh` same-day arms; `cp/cp.py` 36 mutations). Suite `test:r1051-main` (24 checks).

**What was measured first.** 462 production basis sentences since 10/27: pure symptom lists were rare; the usual shape was 「复述病历 → 符合X → 需排除Y」, two thirds recital, the reasoning reduced to 「符合X」. Causes:
- the prompt asked to 「点名关键已记录事实」 first, the schema puts the record-copying `supportingFacts` list right before `clinicalRationale`, and the cap was 100 字;
- the model never sees the criteria table (only the name check does);
- the sentence is written before the name check, the visit-reason check and the deterministic renames, so it can describe a name that no longer stands (round 15: 28 of 74 renamed outputs still said 「符合缺铁性贫血」);
- nothing checks it.
Research: 首次病程记录 requires 病例特点 to be an analysis with pertinent negatives and 拟诊讨论 to give 诊断依据 and 鉴别; a 58k-record QC study found 拟诊讨论 without 鉴别点 (37.8%) and 诊断依据 defects (26.0%) the most common faults; Revised-IDEA (JGIM 2021) scores an interpretive summary with semantic qualifiers plus an explanation of the lead diagnosis; ConfiDx / EGDR / DiReCT map criteria to evidence spans.

**What changed.**
- `western-basis-authoring.server.ts` (`CDSS_WESTERN_BASIS_AUTHORING`): at the end of the Western-half transform, after `finalizeWesternPrimaryName`, deepseek-flash fills an outline in reasoning order — `summary` (semantic qualifiers, no list), `criteria` (point from the criteria row when there is one, verbatim record quote), `negatives` (verbatim denials or normal results), `level` (what established it, or what is missing), `exclude` — and the sentence last. A draft on the pre-check name starts in parallel with the name check and is used when the name did not change (`primaryModelJsonTask`, new in `cross-model-small-task.server.ts`).
- The server checks, and on any failure keeps the model's own sentence: length 30–160; the final name (core without 待查) is in the sentence; 待查 only when the name has it; criteria quotes align to the record and not to a denied mention (judged at the quote's start; a quote that opens with its own denial is a whole record sentence); criteria points share wording with the criteria row; at least half of the quotes are reflected in the sentence (the patient's finding, not the criterion wording); level and exclusions are in the sentence; no TCM 证 wording; no 「病历…」 meta wording; no age or sex the record lacks; 「体征」 only with a recorded exam (生命体征 is not one); 「未满N」 only from the row's `durationThreshold`; digits from the record, the name or the criteria row (digits after a Latin letter are names: B12, HLA-B27); not more than 60% verbatim record runs. Ungrounded single negatives or criteria are dropped, not fatal.
- The accepted sentence then goes through the existing patient-claim check (`decidePatientClaimRemovals`, only this sentence; smallest-unit removal; back to the model's sentence when under 30 characters remain). The checker is injectable for tests.
- The record text is `clinicalGroundingText` (labelled age and sex lines): in the customer's shape sex often lives only in the structured field, and the first live run rejected 8 of 113 for 「女性」.
- The delivered basis drops an adjacent identical clause (production repeated 「否认突发最剧烈头痛；否认突发最剧烈头痛」 six times on one record; the producing step was not found).
- Interface doc V2.62; suggest the customer rename their panel label 「症状依据」 to 「诊断依据」.

**Iterations, each judged blind by qwen3.8-max (0–2: recital / reasoning missing criteria, negatives or level / all three plus exclusions; hard errors; preference).**

| Version | Set | Accepted | Score old → new | Hard errors old / new | Preferred old / new |
|---|---|---|---|---|---|
| v2 | customer 53 archived pairs (offline) | 49 | 1.10 → 1.31 | 24 / 18 | 19 / 26 |
| v4 (honest gaps, no meta wording, qualifiers need evidence) | same | 48 | 1.10 → 1.50 | 24 / 10 | 10 / 38 |
| live arms (5486864a vs production code, 113 chains, same day) | c10 × 3, held-out 32, 11.05 17, 10.29 34 | 98/113 | 1.03 → 1.49 | 19 / 24 | 31 / 77 |
| v6 (patient's own findings, no 可诊断 for exclusion diagnoses) | 95 live records with equal names (offline) | 84 | 1.07 → 1.52 | 17 / 21 | 25 / 58 |
| v9 = final code (claim check, exam and course checks) | same | 82 | 1.10 → 1.52 | 16 / 11 | 25 / 54 |

The first live run showed what the offline set did not: the new sentence rationalised a name it was told was final (STEMI without an ECG 「依据典型临床表现诊断」) and copied criteria wording as findings (URTI row 「肺部常无异常体征」 with no lung exam). Telling the model to state what is missing, writing the patient's own findings, the claim check and the two structural checks fixed those classes.

**Live arm facts (5486864a vs production code, same day).** Disease identical 113/113, syndrome 110/113 (generation variance), all chains 200; diagnose median within 0.6 s (15.7–17.0 vs 16.0–16.7 s).

**Left as is.**
- About 14% of sentences fail a check and fall back to the model's own sentence (the old style).
- Remaining new-arm hard errors are medical judgement in the sentence (「血常规需完善以确认」 for a clinical URTI diagnosis, FSH/E2 direction, 「尚缺空腹血糖」 with a recorded value) and wording such as 「符合X待查的临床表现」.
- The producing step of the duplicated 「否认突发最剧烈头痛」 was not traced; the delivered surface removes it.

**In production (a2d837af, tag `20261109-a2d837a-prebuilt`, deployed 2026-11-09 about 12:55 Beijing; same release directory and `20260927-dsrepair` override).** Gate green on a2d837af (gate4 was OOM-killed by other sessions and rerun). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 22.2 s, M04 P95 16.5 s). Customer 10 on hospital-b, forced regeneration: all 200, disease and syndrome equal the standard answers, diagnose median 16.9 s; 13 of 15 authored bases accepted in the container log; record 4 reads 「情绪诱发的胃脘胀痛半月，符合消化不良待查…尚缺胃镜等检查，需排除器质性疾病」. Container log before the replacement: `~/telemetry-archive/container-pre-69ee2e5-*.log.gz` on the host. Rollback: image `tcm-cdss:20261108-69ee2e5-prebuilt` with the compose backup in the release directory, or `CDSS_WESTERN_BASIS_AUTHORING=false` in the override.
- **Local build:** other sessions held memory at 1.3–2 GB free for over an hour; it went through with two temporary 1 GB swap files on root and the waiter threshold lowered to 1.4 GB (`pb-when-free-low.sh`); both swap files were removed after `PREBUILD_OK`.

### 11/9 round 40: leftovers found while writing the 11.05 point-by-point reply (2026-11-09)

The user asked for a point-by-point reply to the customer's 11.05 evaluation (solved / customer-side / not adopted), then said 「一起修吧…发现一个问题解决一类问题」 for everything still open. The 17 records were rerun on production a2d837af first (`~/runlogs/r1018/work/r1052/out/`, reply draft `甲方11.05测评点对点回复.md`). Material for the fixes: `~/runlogs/r1018/work/r1053/` (`probe/`, `replay/gate.mjs`, `cp/cp.py` 37 mutations, all caught; two data mutations first had equivalent forms (the section lookup also matches by prefix; 瓜蒌子 = 瓜蒌仁 by identity)). Suite `test:r1053-main` (18 checks).

**Fixed, by class.**
- **Fallback advisories read the red-flag predicates.** `narrativeFallbackAdvisories` kept its own bare term list, so a case could lose the red flag and keep the advisory:
  - 「神疲嗜睡」 still raised 「意识水平改变…」 (record 11) although round 37 had taught the discriminator reader the fatigue framing. The weak anchor and the fatigue words now live in the compact runtime table (`weakAnchors`, `fatigueFraming`, built from the source table's `quoteAnchors`); `redflag-discriminators.ts` exports `isFatigueFramed` / `WEAK_CONSCIOUSNESS_TERMS`, and both the screen and the gate read them (`hasSomnolenceBeyondFatigueFraming`, judged per comma clause).
  - A stable post-stroke record (record 15, no red flag since round 37) still got the neuro advisory: `hasOnlyStableResidualNeurologicDeficit` demanded residual wording on every mention, while the red flag accepts chronic course, the same deficit chronic elsewhere and historical framing. It now asks the red-flag reading (`hasCurrentFocalNeurologicDeficit` false) plus at least one explicit residual frame, so chronic weakness of unknown cause still gets the advisory.
  - A pregnant patient with only 头晕 and normal recorded BP/pulse got 「妊娠相关腹痛、出血或循环症状…」 (record 11, 「无腹痛及阴道流血」). 头晕 counts only without recorded BP and pulse or with the early-pregnancy instability thresholds (`earlyPregnancyInstabilitySigns`).
- **「需排除需排除」.** The facts model sometimes writes 需排除 into the condition; `groundedDisposition` strips it at the source and `focusWithoutNestedExclusion` at the template.
- **Blood-disorder subtypes (血证).** `textbookDifferentialFitsSubtype` accepted a differential whose text mentions the subtype anywhere, and the 紫斑 paragraph on 温病发斑/丹毒 mentions 鼻衄, so 鼻衄 got 温病 and 丹毒 (record 8). The textbook writes the differentials per subtype; `differentialSections` in `tcm-textbook-disease-subtypes.source.json` records that (from 《中医内科学》血证·鉴别诊断), and `subtypeContrasts` adds the textbook's own contrasts between subtypes (吐血 paragraph 「吐血与鼻腔、口腔及咽喉出血」 → 吐血 is a differential of 鼻衄 and the reverse). Because this edition's 鼻衄 paragraph has only 经行衄血, filtering alone left a man with no differential. Also:
  - `diseaseNameWithRecordSubtype` is the one function for 「血证」→「血证（鼻衄）」; the delivered surface and the differential top-up both use it (the top-up counted by 「血证」 and thought 温病/丹毒 were enough).
  - `resolveTcmDiseaseDifferentialName` keeps textbook subtype names (`subtypeTextbookDifferentialName`) and compares 「same disease」 by the base (「血证」 is not a differential of 血证（鼻衄））.
  - Textbook differential texts are kept for paragraph names that are not disease names (the contrast needs that text); the name list is unchanged.
  - `tcmDifferentialDiseaseFitsPatient` also drops names built on the governed female reproductive / pregnancy terms for men (经行衄血 sits in the 内科 血证 section, so the gynecology-only test missed it).
- **Primary + secondary that form a GB composite.** `compositeSyndromeRename` refused when a secondary existed, so record 3 alternated between 心脾两虚证 and 「心血不足证＋脾气虚证」. A single secondary that is the composite's other organ (with a deficiency word) or other factor (湿) now merges and is removed; other secondaries still block. `test:r1049-main` 7.2 moved to this doctrine.
- **Standby modifications of the opposite thermal pole.** Textbook conditional rows were exempt from the direction check, so 下元虚寒证 delivered 「若兼有郁热，加栀子、黄柏」 (record 13, the customer's 「加减与病情无关」). `standbyHerbOpposesSyndromePole` (tcm-textbook-syndromes; pole from the signed syndrome names via `governedSyndromeLabelAxes`, only when single-pole; herb side from `herbThermalSide`, moved to tcm-knowledge) blocks a 「若…」 row whose condition is not in the record, in `modificationAddBlock` (compile and top-up) and in the M04 prompt's textbook entries.
- **「本例已见」 synonyms.** `modificationConditionAlreadyPresent` read only an 11-entry local table: 「若纳呆腹胀」 against 「食欲不振、食后腹胀」 stayed 「若」. It now also uses the true-synonym groups (`negationGroundingEquivalents`, no hyponyms, exported from diagnosis-safety), a 纳呆 group in the local table, and splits a four-character pair of two symptoms when both halves are recorded.
- **Text.** 「去原方…」 removal claims are dropped whatever their ending when the catalog composition is all present (the model wrote the fragment 「去原方中与本证无涉之偏，」); a method item whose head equals the previous item's tail joins it (活血化瘀，化瘀通络 → 活血化瘀通络); with 停经 + pain or bleeding (`pregnancyPainOrBleedingSignal`) the precautions drop 「服药前先验孕」 and the 「如已怀孕/备孕」 clauses, and a line left with only 「请先告知医生，由医生确认后…」 is dropped.

- **Later the same day, found by the production reruns:**
  - **The 鼻衄 paragraph of this edition lists only 经行衄血.** Contrasts may carry the textbook criterion text inline: 鼻衄's criterion excludes 外伤 and 倒经 (外伤鼻衄), and 齿衄 differs by bleeding site (corpus lines 236523–236524).
  - **The subtyped name has to reach every reader.** `normalizeM03TcmDiseaseDifferentialNames` now takes the record text; it had dropped 吐血/齿衄 as the same disease as 血证.
  - **The delivered fill truncated before filtering.** With no differential it took the textbook's first two items before the sex filter; a man got 经行衄血 + 吐血 and kept one.
  - **`patientSex` reaches the delivered surface on the main stage path** (`diagnosis-api.ts`, from `structuredCaseState`), but not on the M04 continuity-fallback page (`renderM04DeliveryCheckpoint` options). Not changed.
  - **Additions do not repeat a same-source herb.** `withoutMutuallyIncompatibleAdditions` also applies `tcm-same-source-herbs` (new 瓜蒌 group); record 2 had 瓜蒌子 and 瓜蒌 under one condition.
- Old suites moved to the new doctrine: `test:r1049-main` 7.2 (secondary unrelated to the composite), `test:eval924-remediation` 6.5 (the call now passes the record text).

**Replay.** Gate, old (HEAD) vs new, 21,276 records: 36 changed. All 36 are removals of the two fallback advisories (fatigue-framed 嗜睡, stable post-stroke residuals, early-pregnancy hyperemesis with normal vitals), and every one was read. No status, dose mode, red flag or missing-item code changed.
- The first version of the dizziness rule also removed the obstetric advisory from A-eme-0393 (34 weeks, BP 150/95, proteinuria, 头晕). The hypertension and ≥20-week thresholds (`pregnancyDizzinessCounts`, NICE NG133) restore it.
- The first version of the somnolence check judged occurrences with its own negation reading and added 4 advisories that `hasTerm` does not give. It now uses `termOccurrencePositiveAt`, extracted from `hasTerm`.

**Measured on production 2c7e6dbf (customer's 17 records of 11.05, their own archived requests, lineage 不限).**
- 17/17 complete and dosed; every record has ≥2 TCM disease differentials and ≥2 distinct modification conditions.
- None of these appear: 「需排除需排除」, 「无涉之偏」, 「化瘀，化瘀」, 「先验孕」, or the 「意识水平改变」 advisory.
- Record 3: 心脾两虚证. Record 8: 齿衄 and 吐血, both written against the record. Record 13: three modifications that fit the patient. Record 15: no advisory; method 「益气扶正，活血化瘀通络」. Record 17: no pregnancy-test lines.
- `regress:prod-smoke`: 0 failures, run alone (M03 P95 24.2 s, M04 P95 18.6 s; round 39: 22.2 / 16.5 s).
- Deploys: e587cb2a, then fdfa31f4, then 2c7e6dbf, the same evening. Each passed `verify:release` (300 suites + 4) and `verify:deployed-image`. Counter-proofs: 37 mutations, all caught (`cp/cp-full.log`). The customer's 10 standard cases on production (hospital-b): disease and syndrome as the standard answers 10/10, no red flag, all dosed, every case ≥2 TCM disease differentials.

**Left as is.** 病历5 keeps the history-stated 慢性浅表性胃炎 with 「本次未行胃镜」; 病历2's syndrome stays the textbook name 风热外袭证; 病历10's doses are not scaled to the original formula's proportions. The updated point-by-point reply is `~/runlogs/r1018/work/r1053/甲方11.05测评点对点回复.md`.

**In production (2c7e6dbf, tag `20261109-2c7e6db-prebuilt`, same release directory and `20260927-dsrepair` override).** Rollback: image `tcm-cdss:20261109-fdfa31f-prebuilt` (or `…a2d837a…`) with the compose backups in the release directory. The last local prebuild needed a temporary 1 GB swap file on root and a 3 GB memory threshold (`pb-when-free-low.sh`); the swap file was removed after `PREBUILD_OK`.

### 11/10 round 41: the review report's ten classes fixed at the root (2026-11-10)

On 11/10 a review was run that only read and changed nothing (`~/runlogs/r1018/work/r1054/甲方历轮问题回顾与下一轮风险-20261110.md`). Its finding: the problems the customer had named were solved on the records they were found on, but the same classes came back on new records. The user then asked for all ten recommended fixes, plus deployment and testing. Acceptance does not use the customer's old records. It uses `sets/new40.json`: 40 new records written by a separate agent, covering diseases and ages the customer had not tested, with expectations written before any run. Each output was reviewed blind by Claude subagents (`review/BRIEF.md`, X/Y arms randomized).

Material: `~/runlogs/r1018/work/r1055/`:
- `PLAN.md`, `probe/`, `research/`;
- `replay/gate.mjs` (old tree `/var/tmp/r1055-old`);
- `cp/cp.py` (counter-proofs);
- `gen.sh` (local arms), `run-prod.py` (paced production runs);
- `classscan.py` and `recheck.py` (class scan and re-check of named items, both reading r1054's panels).

Suite: `test:r1055-main`. Class fixtures: `chest-tightness-cue-of-other-item-or-habitual-trigger`, `mucopurulent-stool-not-gi-hemorrhage`.

**What was wrong, and the fix, by class.**
- **病机 confidence and boilerplate.**
  - **Location axis.** When every location had its own verbatim basis, a model-written `bounded` used to stay `bounded` with a count sentence (「病位“肺、胃”的病历依据有2条」). Now that case is delivered `resolved` (`diagnosis-visible-summary.ts`, `unexplainedBounded`). Synonymous locations count as one location (`canonicalTcmLocationTerm`).
  - **Nature axis.** The same rule now applies without requiring tongue and pulse.
  - **Count sentences.** Every 「依据有N条」-type sentence is gone, from both reasons and confidence.
  - **One-dimension cold/heat downgrade.** This used to fire blindly. Now the record is read for the other dimensions first (`tcm-cold-heat-signs.source.json`: 12 dimensions from 《中医诊断学》 寒热辨证, judged per clause with `clauseLocalMentionPolarityAt`). If support is found, it is added to the basis. If not, the reason names the single sign 「寒热属性目前只见于「…」，尚待核实」.
  - **Deficiency heat.** 虚热/阴虚火旺 count as root deficiency, not branch excess (标实 + 虚则补之 contradiction).
  - **Uncertainty item.** It reads 「辨证所需信息尚不完整」, or 「急危重风险尚未排除」 on a red flag. The old system names are filtered out.
- **血证 subtype.** It is now taken from the earliest **affirmed** mention (chief complaint, then 现病史, then the whole record), read with `recordMentionPolarityAt`. Denied, unassessed, historical (既往/曾/N年前) and tongue 瘀斑 mentions no longer choose 紫斑 or 尿血. More written forms were added to `tcm-textbook-disease-subtypes.source.json`.
- **Original formula, processing, guide herbs.**
  - **Processing in the herb name.** The processing column is merged into the delivered herb name (土炒白术, 酒炙/盐炙, 当归身/尾, 炭), and 方义 mentions follow (`processedNameFromColumn`).
  - **Original preparations.** (Superseded the next day by the original-composition table, see the root-cause-1 section below; the script and file named here are deleted.) `scripts/build-formula-original-text.py` derived `tcm-formula-original-text.json` (878 formulas) from the local classic corpora: the original preparation of each herb (炙甘草, 炒酸枣仁…) and its guide herbs (生姜/大枣). `CONVENTIONAL_ORIGINAL_PREPARATIONS` covers 甘草/黄芪 炙 and 酸枣仁 炒, the conventions the corpus does not spell out.
  - **「原方」.** It is written only when the table matches the original, guide herbs included. Otherwise the guide herbs are named in the usage line.
- **Textbook formula 出处.** Five textbook representative formulas carried a textbook as 出处 (加味清胃散, 逍遥蒌贝散, 泻心导赤散, 补虚汤, 参蛤散; customer 11.05 病历13 「《中医儿科学》？？」).
  - `scripts/build-textbook-formula-sources.py` takes the original book from the local textbooks' formula appendices, line by line, keeping a source only when it reduces to one non-textbook book. It adds 89 web-checked entries (`tcm-textbook-formula-sources-web.source.json`, each with URL or corpus line and quote). Result: 632 formulas with a source.
  - `textbookFormulaOriginalSource` uses this table only when the catalog has no source, and only when the composition agrees (same-name, different formula). A formula still unknown gets no textbook name.
  - 济生肾气丸's source is now 《济生方》（原名加味肾气丸）.
- **Two over-called red flags** (deterministic, class fixtures, replay below).
  - Chest tightness: a frequency word (频作/频发/频繁) modifies only the item right before it (`changeCueHeadsSiblingSymptom`). A habitual emotional trigger (每逢/每因… + emotion word, chronic course, no exertion in the clause; `habitualEmotionalWorsening`) is not an acute worsening.
  - Mucopurulent stool (痢疾 「黏液脓血便，赤白相兼」) is not active GI bleeding in either bleed path (`mucopurulentStoolAt`). It gets its own advisory: 「黏液脓血便需优先完善粪常规与粪培养…」. The reading counts only when the match itself contains 便/痢 or the nearest preceding subject in the sentence is stool. 痰中带脓血, 带下赤白相兼 and 肛门/肛旁流脓血 do not count, and neither does 「不夹杂脓血」 (`mucopurulentMentionIsStool`, `MUCOPURULENT_LOCAL_DENIAL`; the first cut gave all four the stool advisory in the replay). Six or more stools a day in the mention's sentence (one of the two Truelove–Witts criteria for severe ulcerative colitis) tighten the window to 24 h without a red flag.
  - Discriminator quote anchors (data only): non-blanching rash needs 不褪色/瘀点/瘀斑/紫癜 in the quote (typical varicella had been read as one), neck stiffness needs 强直/抵抗/脑膜刺激 (「颈软」 had been read as one), and cyanosis needs 发绀/紫绀/青紫 (「四肢末梢稍凉」 had been read as one).
- **Treatment-card wording.**
  - OCR forms of 㨰法, 施法于 and 伏免→伏兔 are fixed (`textbookOcrFixed`).
  - 小儿推拿 is not given at 14 or older (`techniqueContraindications`).
  - 灸 sentences are dropped when the signed method is yin-nourishing or heat-clearing (`moxibustionUnsuitableForSyndrome`).
  - The system phrases 「门诊项目频次参考」 and 「先按红旗处置」 were rewritten.
- **Modifications.**
  - Partner rows give the reason from the herb's verified function plus 「助X治…」, instead of 「与X同用，针对」.
  - Dose-less 「调整」 rows are dropped while two conditions remain.
  - A processed added herb (炒麦芽) is dosed and checked against its base herb's ChP range, unless the base herb is toxic.
  - Population cautions on modification rows need a pharmacopoeia basis and a patient who can belong to the population (8-month boy, m24: 「佩兰孕期慎用，本例有孕期记录」 came from 「母亲孕期体健」).
- **Western basis.**
  - 「尚缺X」 is removed when the record already has X (`recorded-test-claims.ts`, with test-name groups in `clinical-test-name-groups.source.json`; the same groups feed the exam-result notice).
  - 「无新发X」 is a qualified denial, not 「否认X」.
  - An established-diagnosis link moves the old name to the candidates, not to the differentials.
- **Method items.**
  - Delivered items are governed four-character methods (`governedFourCharacterMethodTerms`). 「X、Y」 joins become one governed term or stay two items.
  - A same-head pair keeps one item.
  - Textbook text is left verbatim.
- **Red-flag care, cautions, pending items.**
  - **Red-flag care.** On a red flag, diet and exercise say 「急危重情况尚未排除，请先到急诊就医…」, the usage line opens 「急诊排除急危重情况、经医生确认后方可服用」, and 少量多餐/温服/喝粥 precautions are dropped.
  - **Pregnancy cautions.** They are shown only with a ChP label or a pharmacopoeia basis (`boundaryRuleShown`). 止血药 lose 「出血倾向」.
  - **Contradictory uncertainties.** An uncertainty that asks about a denied finding is dropped.
  - **Preschool children** get play-type exercise, not 八段锦.
  - **Duplicated evidence.** A chain evidence segment repeated over 40 characters is removed.
- **Other items.**
  - The secondary-rule note no longer appears when no secondary was set.
  - TCM differentials are deduplicated after name normalization, and the disease itself is never a differential.
  - The anorectal "needs inspection" note is skipped when the record documents the inspection.
  - 「去A、以B易之」 is split so that a true clause survives.
  - 火麻仁 is 捣碎.
  - 三黄片 next to a decoction with 大黄 counts as duplication (a potent shared herb).
  - Medication readers: a bare next-sentence 「已停药」, a completed course and 自服 make a drug past, and 「至今仍在服」 keeps it current for precautions.
  - Element support (`m03-element-support.server.ts`): the root and branch filters run independently, negated element mentions are not withdrawn as claims, and 「示」 is an assertion marker (10.26 病历2 「示气血不足」).

**Measured** (local route harness, customer request shape. Baseline = production 2c7e6dbf. "After" = 322c0aff, the first commit of this round; the later fixes were checked on targeted cases and on production.)

| | Baseline | After |
|---|---|---|
| new40 blind review: column failures / records with no failure | 50 / 9 | 38 / 16 |
| Joined 治法 items (r1054 class scan) | 9 | 2 (both textbook verbatim) |
| Count/boilerplate axis reasons | 11 | 0 |
| System wording on cards | 17 | 0 |
| Textbook named as 出处 | 4 | 0 |
| 血证 without subtype | 2 | 0 |
| Named items from r1054 still reproducing (recheck) | — | 2 of 74 |

- Gate replay against production (21,281 records, every change read): 54 changed. 6 lose the chest-tightness red flag, and in each the frequency word belongs to another item (太息频作, 小便频繁, 夜尿频繁, 矢气较频繁, 呃逆频繁). 2 chronic mucopurulent-stool records lose the GI-bleed red flag and get a 3-day evaluation. 46 mucopurulent-stool records get the stool advisory instead of the bleed advisory, or a new or changed window (9 at 24 h). Nothing else changed.
- Counter-proofs: 73 mutations, all caught. Four were first masked by another guard and got an isolating test: 2.1, 5.1, 7.1 and 8.1, as were the qualified bleed path (5.5), the infant population guard (11.2, now built from the real record shape) and the anal-discharge subject (its two halves mask each other, so they are reverted together).
- **Production, same 40 new records, blind review (5 Claude reviewers, same brief, X/Y randomized, key in `keys/blind-map2.json`; production 2c7e6db vs 6d6f788).**
  - ❌ findings 53 → 31; records with no ❌ 5 → 17; 欠妥 findings 114 → 93.
  - The class scan on the same outputs: system wording 17 → 0, 「与X同用，针对」 boilerplate 11 → 0, spliced 治法 items 9 → 2, 「标实 + 虚则补之」 8 → 3, textbook named as 出处 4 → 0, unsubtyped 血证 2 → 0, 「调整」 rows without a dose 6 → 2.
- **Named items.** 73 of the 74 items the customer named across 10.26 / 10.29 / 11.05 no longer appear on production. The remaining one is model judgement: a 暑湿 rationale that writes 「湿重于热」, in 1 of 2 runs.
- **Found by the production probes and fixed in a second deploy (bda3b4d).**
  - m24 (an 8-month-old with oral thrush, 「精神反应好」) had a NICE NG254 「哭声微弱、尖直或持续不止」 red flag from 「伴烦躁哭闹、吮乳时啼哭」. The cry concept now has quote anchors.
  - 「大便偏溏」 kept raw 白术. The 便溏 cue group gained 偏溏/溏薄/稀溏/便稀/溏泄/不成形 for the five processing rules that carry it.
  - Both cases were regenerated on production and are fixed.
- **Left by the production review (not fixed, per the stop rule).**
  - The governed catalog's 人参养荣汤 lists 枸杞子 and 首乌藤 instead of 桂心, so 「本方用人参养荣汤原方」 passes a check against a modernized composition.
  - Formulas with no catalog entry (柴胡葛根汤) are compared with the textbook's modified composition, so 「原方」 is accepted.
  - The follow-up 「需排除X」 can name the disease the Western diagnosis has already established (细菌性痢疾, 肝硬化失代偿).
  - Raw 半夏 in internal decoctions (2 of 40).
  - A model-written 煅 on 石决明 used for 平肝潜阳 is now visible in the herb name.
  - Model judgement: 内痔 without findings, 真心痛 read as 胸痹, the 子肿 白术散 homonym, Western names firmer than the tests allow (功能性消化不良 under 6 months, 丝虫病, 化脓性脑膜炎 without CSF).
- **The class scan's day-count check is not a defect.** It flags M03's 「请服完本次的药后复诊」 (24/40). M03 is written before any prescription exists; the days are in the prescription's follow-up node and M05's first review.

**Left as is.**
- 白术散 for 子肿 can lock a same-name different formula: the catalog has several 白术散 entries, and the lock does not compare composition.
- Composite naming of 气血两虚 when only the element check passes.
- m21 keeps a single TCM differential when the textbook lists one usable name.
- Model judgement: 「湿重于热」 written into a 暑湿 rationale without grouped evidence.

**In production (bda3b4db, deployed 2026-11-11 about 01:23 Beijing; tag `20261110-bda3b4d-prebuilt`; 6d6f7887 went out about 00:03; same release directory and `20260927-dsrepair` override).**
- **Verification.**
  - `verify:release` green: 301 suites plus the four fresh-artifact suites.
  - `verify:deployed-image` passed both times: commit, digest, strictReady, and both model families live. On bda3b4d, `regress:prod-smoke` had 0 failures (M03 P95 15.7 s, M04 P95 15.5 s).
  - On 6d6f7887, `regress:prod-smoke` had 0 failures (M03 P95 10.2 s, M04 P95 14.9 s). It was run with a preload that retries only connect-phase timeouts (`~/runlogs/r1018/work/r1055/fetch-retry.mjs`), because about one in three new connections from this machine to the host timed out that evening. Two plain runs each died on one such timeout after all samples had been answered.
- **Rollback.** Image `tcm-cdss:20261110-6d6f788-prebuilt` (or `…20261109-2c7e6db…`) with the `docker-compose.yml.pre-*` backups in the release directory. The second deploy's upload was fast, so the container switched while the 10.29 probe batch was running; part of that set ran on bda3b4d. The container log from before the replacement was **not** archived: neither the deploy script nor I did it.
- **The local build was the hard part.**
  - `next build` reaches about 5 GB of anonymous memory. Other sessions held all but 0.6–3.5 GB, and total RAM on this VM moved between 6.2 and 7.8 GB, so physical memory was taken back under the build.
  - Three attempts were OOM-killed, two of them with 4 GB of temporary swap on root (the swap files were barely used at the kill). One kill also took another session's `orca-ide`.
  - After that the build ran with `oom_score_adj=1000`, so that any further OOM would kill the build first, and with `config.cache = false` in the build copy (the in-memory webpack cache was held through page-data collection).
  - It went through once 3.5 GB was free for a minute (`pb-wait2.sh`).
  - /home had 0.4 GB free. The build tree went on root after the user approved removing other sessions' /tmp entries that had not changed in 24 h and that no process held open (6 GB; list in `tmp-cleanup-20261110.txt`).

### 11/11 round 42: round 41's leftovers except catalog compositions (2026-11-11)

The production blind review of round 41 left six items. The user asked for root-cause solutions after research, then said 「根因一先不动，先把其余的做了，都按你推荐的来，然后测好后部署交付」: the governed catalog's wrong original compositions (人参养荣汤, 柴胡葛根汤, 白术散 homonym) are **not** part of this round. Material: `~/runlogs/r1018/work/r1056/` (`probe/` offline checks and their JSON, `replay/processing.mjs`, `cp/cp.py`, `gen.sh`, `chk.py`, `out/`). Suite `test:r1056-main`.

**Root causes found while researching** (all six items, including the deferred one):
- **Catalog compositions.** 545 governed entries come from the Shenzhen dispensing-code standard SZJG/T 38.2-2011: dispensing names (姜天麻, 煅石决明, 黄芩片) and some modernized compositions under an original-book source (人参养荣汤 with 枸杞子/首乌藤, no 桂心). 「原方」 was checked against that same table. The correct originals are in the local corpus (《局方》 line 5450) and in a mis-keyed sibling entry 「人参养营汤」. 188 of 301 comparable entries differ from a same-book original, mostly in writing noise. **Deferred by the user.**
- **煅石决明 was not the model's.** The M04 model copies dispensing names from the catalog composition it is shown; 《中药学》 says 「平肝、清肝宜生用」.
- **生半夏** came from bare 半夏 in modification rows (textbook 加减 「加半夏」), and the round-37 processing rules skipped every toxic herb.
- **「需排除X」 when X was diagnosed**: the follow-up exclusion comes from the facts layer, written before the Western diagnosis; nothing reconciled the two.
- **Western names firmer than their basis**: 3 of 4 cases had a basis saying 「尚不能确诊」/「尚缺脑脊液检查…确立诊断」 while the name was definitive; the name and the basis were two independent conclusions.
- **内痔**: the textbook diagnosis points say 「血液与大便不相混合」; the record said 「与大便相混」. Nothing compared a TCM disease with its diagnosis points. **真心痛** had no textbook section, so the pick could only offer 胸痹.

**What changed.**
- **Herb forms by textbook purpose** (`herb-processing-forms.ts` `purposeProcessedHerbName`; table `tcm-herb-purpose-processing.json` from `scripts/build-herb-purpose-processing.py`, cut from the 《中药学》 usage/caution/function lines in `tcm-herb-textbook-references.json`: 60 herbs, every row with its sentence and line).
  - Must-process herbs (「内服一般炮制后用」「内服制用」「内服须经炮制」: 半夏, 天南星, 白附子, 附子, 川乌, 京大戟…) written bare get a processed form chosen by the herb's own function (姜半夏 「降逆止呕」, otherwise 法半夏; 制附子, 制川乌). The dose must fit that form's ChP max (川乌 6 g stays as written: 制川乌 max 3 g). This reverses round 37's 「毒性药不动」 for these herbs only (user decision); the processing column of such a herb is merged into its name the same way (附子 + 制 → 制附子).
  - A written form changes only when a whole, non-generic purpose phrase of another form is in the herb's own function text and nothing supports the current form (煅石决明 「平肝潜阳」 → 石决明; 盐黄柏 「清热燥湿」 → 黄柏). Catalog dispensing names yield to this rule; original-text preparations (`governedFormulaOriginalPreparations` with a preparation) still win.
  - Adding processing to a non-toxic raw herb needs a 3+ character purpose phrase in the herb's own `function` (牛膝 「补肝肾，强筋骨」 → 酒牛膝); role and target-pathogenesis text is not read (it often carries formula-level words: the first cut turned 黄芪 「补气固表」 into 炙黄芪 via 「益气」 in 47 saved prescriptions). The nine round-37 herbs keep their record-cue rules. `「多…用」「可…用」` statements are not used.
  - Replay of the delivered surface over 473 saved prescriptions: 65 changed, every pattern read.
- **Follow-up vs established diagnosis** (`priorityTargetWithEstablishedDiagnosis` in `diagnosis-safety.ts`): when an exclusion item (「或」 alternatives count as one item) is the page's own non-待查 Western primary (cores compared after dropping 急性/慢性/期), the plan reads 「已考虑X，请在…内到相关专科就诊，完成〈依据里的尚缺…〉并评估病情轻重」; other exclusions stay in brackets. Pathway targets (breast, DKA, red flag) are untouched. One function for the diagnose page, prescribe page, decoction node and M05 first review; the old-style sentence from a stored diagnose page is replaced, not duplicated.
- **Western establishment** (`western-basis-authoring.server.ts`): the basis outline now answers `established` before `level`. When it says no, another vendor (`crossVendorConfirm`, qwen3.8-flash, evidence first) confirms, and the name becomes 「X待查」 through the D-type path (`applyWesternNameCorrection`; 「符合X」 → 「考虑X可能」). It is asked only for four classes (`establishmentQuestionable`; words in `western-establishment-check.source.json`): criteria rows that need tests the record has none of (required-test entries split per listed test), course thresholds when the stated reason is the course, the closed emergency-name list, and exclusion diagnoses (功能性/神经症). Offline on 173 saved diagnoses: without the gate 25–38 renames with 6–13 wrong (clinically diagnosable diseases such as 短期失眠, 急性鼻窦炎, typical symptoms with FPG 9.8 diabetes); with it 12, all of the intended class. Switch `CDSS_WESTERN_ESTABLISHMENT_CHECK=false`.
- **TCM disease vs textbook diagnosis points** (`m03-disease-points-check.server.ts`, `textbookDiseaseDiagnosisPoints`): deepseek proposes a contradiction or a missing required sign with verbatim quotes, qwen verifies; the point must be verbatim in the textbook points, the record quote must align and not be someone else's or unasked; a missing sign counts only for points that describe a sign or exam finding (`tcm-disease-points-check.source.json`). A direct contradiction may leave the better disease unnamed (classification names such as 血证 are not offered by the checker; candidates are shown with the record's subtype, 「血证（便血）」). Then the TCM half is redrawn once (same path as the visit-reason check). Offline on 173: first wording 5 triggers (4 right), final 2 (both right), about 0.9 s in parallel. Switch `CDSS_M03_DISEASE_POINTS_CHECK=false`.
- **真心痛**: section and seven rows from 《中西医结合内科学》 心肌梗死 (lines 130534–130561; the chapter says 「本病可归属于“真心痛”范畴」) in the textbook supplement; definition and differential from the 《中医内科学》 胸痹 section. `true-heart-pain.ts` pins it first in the disease pick and the M03 candidate block, with a notice, when the record affirms chest pain + persistence (持续不缓解, 含服无明显缓解) + a collapse sign (大汗淋漓, 皮肤湿冷, 面色苍白…; `tcm-true-heart-pain-signs.source.json`) and the gate has an acute cardiac red flag.

**Measured** (local route harness, customer request shape, frozen worktree on ab61db9a; round 41 = its own local `*-new` arm on the same records; 155 chains: new40, new36, the customer's 10 × 3, 11.05's 17, held-out 32).

| | Round 41 | Round 42 |
|---|---|---|
| Follow-up 「需排除X」 that is the page's own Western diagnosis (new40 / new36) | 6 / 2 | 0 / 0 |
| Bare must-process herb in a prescription (new40 / new36) | 4 / 4 | 1 / 1, all 附子 with a 「炮」 column (merged into 炮附子 by 4baa0c5b) |
| 煅石决明 written for 平肝潜阳 (new40 / new36) | 1 / 2 | 0 / 0 |
| m02 内痔 (no hemorrhoid signs) / m39 胸痹 (persistent pain, sweating, cold skin) / m12 功能性消化不良 at 3 months / m40 化脓性脑膜炎 without CSF | as reviewed | 血证（便血） / 真心痛 / 功能性消化不良待查 / 化脓性脑膜炎伴脓毒性休克待查 |
| Disease, syndrome identical to round 41 (new40, new36, 11.05) | | 37/40 and 39/40, 35/36 and 35/36, 16/17 and 15/17 |

- P0 audit over all 155: dosed 155/155; dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy-prohibited / child-toxic / organ / active-bleed blood movers all 0; 9 red-flag cases dosed with adoption blocked; fewer than 2 TCM disease differentials 1/155.
- Customer 10 × 3: disease and syndrome equal the standard answers in 10/10, identical across the three runs, no red flag; 病历2's Western name is now 心脏神经症待查 (no ECG in the record).
- Held-out 32: disease 29/29, syndrome 29/29 against the reference answers.
- In the run, the establishment check renamed 10 (2 more declined by the verifier): 心脏神经症 (customer case 2, all three runs; no ECG), 功能性消化不良 (m12, 3 months), 化脓性脑膜炎 (m40, no CSF), 小儿厌食症 (1 month), 异位妊娠破裂 (no hCG/ultrasound), 阴道炎, 慢性功能性便秘 (「半年」 read as under 6 months, borderline). The points check redrew once: held-out S188 (T 35.2, P 42, BP 82/48, drowsy) 眩晕 → 厥证·阳气衰微证, 四逆汤.
- Counter-proofs: 57 mutations (`cp/cp.py`), all caught on the committed code. Five first missed because one guard masked another in the fixtures (a stub that throws was swallowed by `.catch`; the four-class gate masked the 待查 and record-stated guards); each got an isolating case.

- qwen3.8-max with the 10/17 briefs: customer 10 × 3, one failure in one column (run 2, 辅助中药饮片, below), every other column 0, no red flag on 1/2/7/9, disease/syndrome/formula identical across runs; held-out 32 every block 100%.

**In production (4baa0c5b, tag `20261110-4baa0c5-prebuilt`, deployed 2026-11-11 about 08:05 Beijing; same release directory and `20260927-dsrepair` override).**
- `verify:release` green (302 suites + 4 fresh-artifact suites). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 18.3 s, M04 P95 13.9 s). The container log before the replacement is in `~/telemetry-archive/container-pre-4baa0c5-*.log.gz` on the host.
- Probes (paced, regenerated): m39 and 11.05 e05-16 → 真心痛; m11/m14 follow-ups 「已考虑细菌性痢疾…」「已考虑乙型肝炎后肝硬化失代偿期…」; m13 +法半夏, m21 姜半夏, m29 石决明; m40 化脓性脑膜炎伴脓毒性休克待查; m02 not 内痔 (痢疾 on this draw). Model-dependent items varied from the local run: m12 stayed 功能性消化不良, m40's TCM disease was 急惊风 again (the points check did not fire on this draw). Customer 10: every stage 200, standard disease and syndrome, no red flag.
- Rollback: image `tcm-cdss:20261110-bda3b4d-prebuilt` with the `docker-compose.yml.pre-*` backup in the release directory; the new checks alone: `CDSS_WESTERN_ESTABLISHMENT_CHECK=false`, `CDSS_M03_DISEASE_POINTS_CHECK=false`.
- Local build: OOM-killed once at 53 s (swap full from other sessions; `oom_score_adj=1000` made it the victim). It went through with a 1.5 GB temporary swap file on root and a 3.8 GB free-memory threshold; the swap file was removed right after.

**Found, not fixed.**
- **Usage line misses special steps of modifications that apply now.** Customer case 7 (run 2): 「本例已见…加石膏30g（先煎）」 while the decoction line names only 大黄 后下.
- **Western-titled textbook sections delivered as the TCM disease** (流行性乙型脑炎 for m40 on one local draw; round 41 m27 流行性腮腺炎 instead of 痄腮): their first definition sentence does not say 「属中医学“X”范畴」, so `build-tcm-textbook-disease-names.mjs` cannot map them.
- **Deterministic chest-pain rule.** 「胸骨后压榨样疼痛…向左肩放射…大汗淋漓」 alone raises no deterministic red flag; in m39 the flag came from a separate 「胸闷」 sentence and from the facts layer. A gate change needs its own corpus replay.
- Catalog compositions (root cause 1, deferred): done on `fix/r1057-original-formula`, see the next section.

### 11/10–11/11 root cause 1: one authority for a formula's original composition (2026-11-11)

Round 42 above left catalog compositions (root cause 1) out; it was done in parallel in a separate worktree and merged with round 42: **「这张方的原方组成」 had no single authority** (人参养荣汤, 柴胡葛根汤, 煅石决明, 白术散). Commits on `fix/r1057-original-formula`; merged into main (fast-forward) and deployed in round 43 (next section), after its measurement found three defects. Material: `~/runlogs/r1018/work/r1057/` (`NOTES.md`, `pipeline-artifacts-20261110.tgz` = every verifier output, reconciliation decision and saved web page; `cp/` counter-proofs). Working directory during the round: `/var/tmp/r1057` (`jc/` = 1,323 classical books fetched from jicheng.tw and converted to simplified characters). Suite `test:r1057-main`.

**What was wrong.** 545 governed-catalog entries come from the Shenzhen dispensing standard (SZJG/T 38.2-2011): the herb names are dispensing names (姜天麻, 煅石决明, 黄芩片), some compositions are modernized (人参养荣汤 without 肉桂, with 枸杞子 and 首乌藤), and the 出处 still names the original book. 「原方」 was checked against that same catalog, so a prescription that copied it was called the original. The textbook's 「常用药」 was read as the original (柴胡葛根汤: 11 herbs vs 《外科正宗》's 10). A formula was looked up by name only, so the textbook's 白术散（《全生指迷方》） locked 钱乙's 白术散.

**The table.** `src/data/tcm-formula-original-compositions.source.json` (hand-maintained input; `npm run build:formula-original-compositions` validates it and writes the runtime JSON):
- 3,383 formulas keyed (name, canonical book[, variant]) from 293 books. Each herb has its written form, base name, preparation and dose as the original writes them; guide herbs from the decoction instructions are separate (`guideHerbs`, 538 formulas); 25 formulas carry `alternates` (the original's own variant reading, or the 《方剂学》 reading).
- Every row quotes the original text (`evidence[].quote`). The generator checks each quote verbatim: 4,430 jicheng quotes (when `FORMULA_ORIGINAL_JICHENG_CACHE` points at the cache) and 130 local-corpus quotes (88 web quotes are archived, not re-checked in the repo); written forms and preparation words must be inside the quote.
- Tiers: original text 3,236, national classic catalog 2, 《方剂学》【组成】 11, textbook appendix 99, modern source 35. **The Shenzhen standard and a textbook's 「常用药」 are never an original.**
- Table-level data: `bookAliases` (《局方》, 《金匮》, volume and chapter forms), `substitutions` (犀角→水牛角, one way), `equivalentHerbNames` (same drug, different writing: 桂心/肉桂, 凝水石/寒水石).
- How it was built is in `scripts/formula-original/README.md`: 3,644 (name, book) targets; 923 rows parsed by program and accepted only when they agreed with the catalog; the rest verified in batches by Claude subagents, Codex, Kimi and DeepSeek against the original text, every row checked by `check_rows.py`. 49 targets were not found in any source after a second pass and ~85 turned out not to be formulas; those have no row, so the system never says 「原方」 for them.

**Readers (all through `formula-original-composition.ts` / `originalFormulaFor`).**
- `candidateIsOriginalFormula`, the 加减 suffix, `omittedGuideHerbNote`, original preparations (`governedFormulaOriginalPreparations`), 出处 (`textbookFormulaOriginalSource`) and the edit-claim base (`formulaEditClaimBaseIngredients`) read the table. Not in the table ⇒ no 「原方」 wording. `tcm-formula-original-text.json` and its generator are deleted.
- **Identity is name + book.** `originalFormulaFor(name, {book | textbookRowId})`: an explicit book; else the textbook row's cited book (`textbookCitations` in the runtime JSON) **when it governs** (`textbookCitedBookGoverningIdentity`: the catalog has no such formula, or its entry is from the same book, or it is another book's homonym); else the governed entry's book; else the name only when one book has it. With a book given, another book's homonym is never borrowed. Textbooks often give a different first source for the same formula (玉屏风散 《丹溪心法》/《究原方》: 675 citations differ from the governed book, only 16 are homonyms), so a differing citation alone does not change identity: the first cut made 龙胆泻肝汤 「加减」 against 《兰室秘藏》 although the prescription equalled the governed 《医方集解》 baseline.
- **Homonyms are not locked.** When the textbook row cites a book other than the governed entry's and the two share under 60% of the smaller composition, the governed entry is not locked in M03 (`textbookCitedFormulaIsGovernedHomonym`), the 出处 is the cited book, and M04 gets that book's original in `buildTextbookFormulaContext` next to 「教材常用药」.
- **Herb comparison for 「原方」 and reconciliation only** (`originalHerbMatches`, never for dose or safety): same identity, registered equivalent writing, an undivided ancient name vs one of its varieties (芍药—白芍), a one-character origin prefix or form suffix (木通—川木通, 滑石—滑石粉). 白芍 vs 赤芍 and 苍术 vs 白术 are different.
- **Delivered original preparations are unchanged in scope**: 甘草炙, 黄芪炙, 酸枣仁炒 and what the national classic catalog writes; 「酒洗」 and other ancient preparations are recorded but not delivered. A catalog dispensing name is not an original preparation (天麻钩藤饮 no longer yields 煅石决明/盐杜仲; 四妙丸 盐黄柏 only by the r1056 purpose rule). Formula names that start with a herb name are protected from herb renames (龙胆泻肝汤).
- **What the model sees** (`formula-baseline-display.ts`): the M04 compilation baseline, the M03 recall card, the deterministic fallback and `compositionLogic` (M04 prompt, prescription JSON, HIS) print base herb names plus original preparations. Toxic herbs keep their processed catalog name (姜半夏, 制川乌, 炮附片, 制白附子, 醋甘遂): a counter-proof showed the first guard compared toxicity labels only, so 炮附片/黑顺片 were shown to the model as 附子. `test:r1057-main` 6.1 found the `compositionLogic` leak (「组成：姜天麻…煅石决明」).

**Catalog × table reconciliation** (`formula-original-reconciliation.ts`, `npm run report:formula-original-reconciliation`). 2,896 governed entries have an original of the same name and book. Every difference was judged against the original text (decision briefs in `scripts/formula-original/`; common-tier formulas reviewed separately with the original, the 《方剂学》 reading and the old entry side by side):
- **459 catalog entries corrected** through the collation channel (`ADJ-ORIG-20261110`): 416 project-supplement entries (many had compositions cut off at 7–9 herbs), 42 Shenzhen-standard entries (人参养荣汤, 艾附暖宫丸, 附子理中汤, 四七汤, 加味五苓散, 胃苓汤…), 1 national-catalog entry. Collation keeps the catalog's existing same-drug spellings (银翘散 stays 荆芥; 荆芥/荆芥穗 are registered as one drug) and guide herbs, keeps processed names for toxic herbs, and leaves ambiguous ancient names that have a per-formula variety adjudication (芍药) to that table. 抵圣丸's 出处 was wrong, not its composition (《博济方》 → 《三因方》).
- **162 differences kept, each with a category and a reason** in `tcm-formula-original-reconciliation.source.json`: the original contains what is not dispensed today (麝香, 铅丹, 金箔, 童便…: 71), vehicles (8), modern standard substitutions (清络饮 丝瓜络 for 丝瓜皮, 大黄汤 芒硝 for 硝石), 「…加减」 standard entries, and same-drug writings the matcher does not merge.
- The suite pins unresolved = 0 and no stale accepted entry, so a new catalog or table difference fails the gate.
- Side effects, all read: dose-compilable formulas 2,529 → 2,512. The 38 that lost it are obscure formulas whose original contains something with no decoction piece (蝌蚪, 羊肾, 童子鸡); 21 gained it. No common-tier formula lost it (清络饮 and 大黄汤 would have; they keep the standard writing and are on the kept list).

**Found on the way.**
- Five per-formula variety adjudications were redundant or wrong once the original text was read (黄汤 is 《本事方》 黄耆汤 and writes 白芍药); removed.
- `test:kb-gap-ratchets` single-character list: 神效丸's 「桂」「砂」 are now 肉桂、硇砂; 七香丸 墨 and 紫金膏 葱 are real ingredients.
- Merge with r1056: its test 2.5 pinned 「no function given → 盐黄柏 from the catalog」; moved to the table doctrine.
- Older fixtures that rested on truncated catalog entries were rewritten, not the code: `test:eval924-remediation` 9.1 (益气培元饮 was 6 of 12 herbs), `test:formula-traceability` (调经方 was 3 of 7), `test:r1019-round4-formula` 4.3's premise (四七汤《局方》 is now the real 四七汤).
- The edit-claim base counts a decoction's original guide herbs (四七汤 「加生姜、大枣」 is not an addition); pills do not (十全大补丸).

**Verified.** `verify:release` green on the merged tree (307 suites + the fresh-artifact suites). Counter-proofs: 32 mutations in `~/runlogs/r1018/work/r1057/cp/cp.py`, all caught; five were missed on the first pass (one was the toxic-name guard above, the others got an isolating assertion). The affected older suites were rerun one by one before the full gate, because the gate is fail-fast.

**Left as is.**
- 49 (name, book) targets with no findable original text; the catalog entries stay, without 「原方」.
- 人参养荣汤 and 人参养营汤 remain two catalog entries; the table merges the two writings.
- A handful of textbook-appendix and modern-source rows rest on one web transcription (`tier` says so).
- Not measured on live generation: this round changed data and deterministic readers; no model-facing run was made beyond the prompt-content tests. Round 43 made that measurement before release (155 chains, see below).
- 朱茯神 with no table entry for the formula is shown as 茯苓 (the herb identity table maps it there); with a table entry it is 茯神 (天麻钩藤饮).

### 11/11 round 43: root cause 1 integrated — measured, three defects fixed, deployed (2026-11-11)

The user asked for the r1057 branch (original-composition table, previous section) to be reviewed, integrated and shipped. The branch was a fast-forward of main; it was merged as is and measured before release. Material: `~/runlogs/r1018/work/r1058/` (`gen.sh` + `out/*-new` = branch code, `out/*-fix` = after the fixes; `probe/formula-scan.mjs` compares two arms with the new table; `cp/cp.py`; `pipeline.sh` gate → prebuild → deploy → verify). Suite `test:r1058-main`.

**Measured first** (local route harness, customer request shape; branch 9b1d40b3 vs round 42's own arm on the same 155 records — new40, new36, the customer's 10 × 3, 11.05's 17, held-out 32):
- 「原方」 claims that the original table judges false or unverifiable: 4 → 0 (m09 人参养荣汤 with 枸杞子/首乌藤 is now the 《局方》 twelve herbs with 肉桂; e05-02/e05-04/S102 named formulas with no original in any source).
- Dispensing names in the herb table (黄芩片, 盐黄柏 from the catalog, 制远志, 麸炒枳壳…) gone; what remains comes from the purpose rules (盐杜仲, 麸炒山药 for 便溏).
- m18 白术散 source 《小儿药证直诀》 → 《全生指迷方》. Formulas that became 「加减」 really differ from the original (当归饮子 with 熟地黄 for 生地黄, added herbs).
- P0 audit: 155/155 dosed; every red-line count 0; one record with fewer than 2 TCM disease differentials (as in round 42).
- Disease / syndrome identical to round 42: new40 38/40 / 38/40, c10 30/30 / 30/30, e1105 17/17 / 16/17, new36 35/36 / 36/36, held32 31/32 / 30/32.

**Found by that run and fixed** (each pinned in `test:r1058-main`, 6 counter-proofs, all caught):
- **Customer standard case 9 lost its 消风散 lock (3 of 3).** The textbook row 瘾疹·风热犯表证 cites 消风散《医宗金鉴》; the table has no 《医宗金鉴》 entry, so the homonym verdict fell back to the row's 「常用药」 (金银花/连翘 added, 石膏 dropped), called it a different formula from the catalog's 《外科正宗》 消风散, and M03 locked nothing; M04 wrote its own 消风散加减 signed 《医宗金鉴》. The verdict (`textbookCitedFormulaHomonymVerdict`) now compares only the table's original for the cited book and gives no verdict without one; textbook 常用药 never takes part. Over all textbook rows, the 13 table-based homonym verdicts (白术散《全生指迷方》…) are unchanged; the two fallback ones (消风散, 犀角散《备急千金要方》) are gone. After: 消风散《外科正宗》 原方 3 of 3.
- **Original 「炒黑」 and 「炒焦」 read as plain 炒.** 凉血地黄汤《外科大成》 (a national-catalog formula, so its preparations are delivered) became 炒黄芩/炒槐角/炒地榆/炒荆芥 (new40 m31). 17 source items whose note says 炒黑/炒炭/烧存性 are now 炭, 炒焦 items 焦; delivery renames only to a KB-known same-dose form (荆芥炭, 栀子炭), otherwise the plain herb. Ratchet: no source item recorded as 炒 has a 炒黑/炒焦 note.
- **方义 「去原方药引生姜、大枣」 next to 「原方以生姜、大枣为引，煎时可酌加」** (new40 m08; round 42's n17 had the same with 生姜). `omittedGuideHerbNote` skips guide herbs the 方义 names in a 「去…」 clause (`herbsNamedAsRemoved`; swaps 「去X易Y」 excluded).

**After the fixes** (f9e520f0): c10 × 3 and 8 targeted records regenerated; qwen3.8-max with the 10/17 brief on c10 × 3: every column ≤1 per run (r1 0; r2 西医 1, 饮片 1; r3 饮片 1), no failure on 追问 / red flags / 工程用语. The three failures are both 病历5: the Western basis restating symptoms (round-39 fallback) and a model-written modification row (山药 for 便溏) labelled with the main syndrome's pathogenesis — the same rows appear in round 42's arm.

**In production (f9e520f0, tag `20261111-f9e520f-prebuilt`, deployed 2026-11-11 about 16:45 Beijing; same release directory and `20260927-dsrepair` override).** `origin/main` = f9e520f0 (fast-forward; the branch's own head 9b1d40b3 is an ancestor). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 18.2 s, M04 P95 14.0 s). Probes (regenerated, paced): customer 10 all stages 200, all dosed, standard disease and syndrome, 病历9 消风散《外科正宗》 with the original 13 herbs; m09 人参养荣汤《局方》 twelve herbs with 肉桂 and the guide note; m18 白术散《全生指迷方》; m27 柴胡葛根汤《外科正宗》 with 「去石膏、天花粉」 stated against the real original; m29 no 煅石决明; m31 凉血地黄汤 原方 with 荆芥炭; m08 no 方义/usage contradiction. Rollback: image `tcm-cdss:20261110-4baa0c5-prebuilt` with the `docker-compose.yml.pre-*` backup in the release directory. **The container log before the replacement was not archived** (the deploy script does not do it). Host 37 GB free.
- **Local gate and build under memory pressure.** Other sessions held all but 0.8–3 GB of RAM and the kernel OOM-killed several of their processes. Two lessons: put `oom_score_adj=1000` only on the heavy command, never on the waiting script (it was killed first while idle, twice); and the gate can be run as its parts (`lint`, `test:deterministic`, `test:deterministic:fresh-artifacts`, then `typecheck` when ≥2.9 GB is free) — `tsc` was OOM-killed at 1.5 GB free + 1 GB swap. The build went through at about 4 GB free with a 768 MB temporary swap file on root (removed after). Do not grep for the pipeline script's name in a command whose own text contains it (`ps | grep "[p]ipel"`; the kill loop killed its own shell again).

**Left as is.**
- **病历9 on production was named 「消风散加减」 with exactly the original 13 herbs** (local: 「消风散」 原方 3 of 3; round 42 production: 原方). Re-applying `projectDeliveredReasoning` to production's own output gives 原方, so the name was settled on a path the local runs did not take (production telemetry shows 「M04 quality-tier acceptance after repair」 on those calls). Round 24 saw the same alternation on this case. Not traced.
- **The diagnosis page loads a 46–49 MB JavaScript chunk** that contains the governed catalog (production before this deploy: 46.0 MB `872-*.js`; now 48.7 MB, +2.7 MB for the original table). Pre-existing; some client-reachable module imports the server-side tables.
- 病历5: the Western basis restating symptoms (round-39 fallback) and a model-written modification row (山药 for 便溏) labelled with the main syndrome's pathogenesis; both predate this round.

### 11/14 round 44: the customer reads 病机/复诊/中成药 from the interface; modifications only for what the patient has now; red flags as a dedicated check (2026-11-14)

The customer clarified on 11/14 that 病机数据、复诊计划、中成药推荐 are checked against our raw interface data (their HIS page does not show or use them), and sent a six-row sheet (05-1, 10-3, 11-2, 16-1, T01, T04). The user then decided: standby 「若…」 modifications cannot be confirmed by anyone (decision support, no interaction, the customer will not change their page), so they must not be delivered; red flags get their own check because the customer's page hides the prescription on a red flag but stores it. Material: `~/runlogs/r1018/work/r1059/` (archive digests) and `~/runlogs/r1018/work/r1060/` (`probe/` west-all.py, rf-all.py, rf-tally.py; `rf-cust.json` = 121 distinct customer red-flags requests; `retest.json` = the 20 records of the customer's 11/11–11/12 retest; `gen.sh`; `scan2.py`; `replay/`; `cp/cp.py`; `deploy/`). Suite `test:r1060-main`; class fixture `wuli-weakness-not-negation`.

**What the archive said about the sheet.**
- 11-2 / 16-1: every one of our 11/12 responses said 妊娠呕吐 / 急性冠脉综合征待查 (status 考虑). Only the first 11/05 runs (before round 37) said 妊娠剧吐 / 急性ST段抬高型心肌梗死. 「营养及代谢紊乱」 is in none of our responses. The page shows 好医生 (hys). Since round 34 identical content replays, so "a different run was displayed" does not apply to identical content.
- 「待查」 was never the customer's wording. They asked not to use generic 「病因待查」 (8/20) and not to be more specific than the tests (10.12, acceptance 1.1). 《病历书写基本规范》（卫医政发〔2010〕11号）第十八条（九）: 「对待查病例应列出可能性较大的诊断」, so 「X待查」 plus the missing tests in the basis is the standard form.
- 05-1, 10-3, T01 were ours (contradictory basis, standby 艾叶 row, pathogenesis data). T04 was not (our M05 said 7 days).

**Fixed, by class.**
- **Modifications are only for findings the patient has now** (`presentModificationCondition`, `modificationRowPresentNow`, `CDSS_STANDBY_MODIFICATIONS=true` restores the old doctrine; the M04 prompt is not switched back by it).
  - A 「若X」 row is delivered only when X is affirmed in the record or in the patient quotes M03 adopted (another degree word for the same symptom counts: 恶寒重 for 「若恶寒甚」; 「加重」 does not; a whole verbatim record phrase is kept as written, 「头痛连及项背」); otherwise it is dropped (`trigger_not_present`). Compile, top-up and the delivered surface use the same predicate.
  - The M04 prompt asks for rows on recorded findings the main formula does not cover, triggers in the record's own words without 「若」, textbook entries only when their condition is present. A textbook entry whose wording differs from the record but whose model trigger is a present record phrase is compiled as a present-finding row (no textbook direction exemption).
  - Top-up (`topUpModificationConditions`) writes present-finding rows (「本例已见X」, evidence 患者原文, 「针对」 = the finding's own pathogenesis); the standby prompt is kept for the rollback switch.
  - Also: triggers that are a normal state (「饮食睡眠一般」「纳可」「二便调」) are not modifications (`trigger_not_symptom`); a body-part + symptom term (肢体麻木) is not split into two findings; the same herb is added only once across rows (`withoutRepeatedAddedHerbs`).
  - Old suites that pin standby rows run under the rollback switch (r1019-herbs, -herbs-r3, -round6-formula, textbook-syndromes, single checks in r1020-formula, r1024, r1046, r1049, r1053, stage-contract).
- **Western basis.** 「X诊断已确立；但尚缺Y确认」 becomes 「既往已确诊X；本次未复查Y」 when the record states X as a past diagnosis (病史/既往/诊断为…), otherwise 「考虑X；尚缺Y确认」; a missing test for cause, site or severity is not a contradiction (`westernBasisWithoutEstablishmentContradiction`, delivered surface; the basis-authoring check rejects such sentences and 「未记录」 meta wording). A basis citing a test the record lacks (「结合血象」「血常规示…」) loses that phrase (`withoutUnrecordedTestCitations`). `recordStatesWesternDiagnosis` moved to `recorded-test-claims.ts` (the delivered surface needs it; re-exported from the server module). Symptom + 待查 names: the basis names the most likely diseases (规范 第十八条（九）).
- **History-stated disease → Western name.** The 【既往确诊病与本次主诉】 paragraph now also tells the Western half to write that disease's flare (11.05 病历2: 乳蛾 with 急性咽炎 → 急性扁桃体炎).
- **Pathogenesis data.**
  - Red-flag boundary sentences in 把握度说明 / 待核实 / 红旗处置 / mustCollect are reworded (「急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。」); the anchor stays.
  - Syndrome layer: when location and nature are both delivered `resolved`, tongue and pulse are recorded and the case is not a red flag, a model-written `bounded` is delivered `resolved`, overview confidence 中, and the model's reason moves into 待核实 (`withSyndromeResolutionFromAxes`).
  - 待核实 items that say they are settled (「已明」「已排除」) are dropped (`uncertaintyAlreadySettled`).
  - The element-check uncertainty is case-specific (「本例虽见A、B，未见X的辨证要点（…）成组出现」) and keeps the key points in the 「未见」 clause, so the pulse sanitizer no longer rewrites them to 「脉象待核实」.
  - The chain head is not labelled with a textbook row whose syndrome name differs from the delivered composite name.
  - **Element support judges entailment against the composite name the delivered surface will write** (心血不足证 → 心脾两虚证). Before, 「心气亏虚则鼓动无力而心悸气短」 could be withdrawn as an unentailed element.
  - **「无力」 is not a negation cue** (`maskNonNegatingWuWords`): 「鼓动无力而心悸气短」 was read as a denial of 心悸, contradicted the record, and the sanitizer deleted the clause — total pathogenesis began 「劳则更甚；…」 (customer retest 「心悸、气短、乏力3月」, 1 of 3 local runs). Class fixture `wuli-weakness-not-negation`.
- **Patent medicines.** Label placeholders (「尚不明确」「未载明」 as a whole segment) do not enter `riskNote`; `usageBoundary` is the label's course sentence (「服药2周症状无缓解，应去医院就诊」) and `relationship` is written from `positioning` instead of empty strings.
- **Follow-up and red-flag details.** A report pasted into 辅助检查 with another person's age or sex (「6岁女童」「38岁男性」 for a 30-year-old man) is not an age conflict any more (dosed); the gate adds an advisory and both prompts get 【辅助检查核对】 (`auxiliaryReportForeignPersons`). The pregnancy pathway says 「如出现阴道流血或腹痛」 (not 「腹痛加重」); urgent signs no longer read 「如出现突然出现…」. 真心痛 signs include 「大汗」「汗出」 (textbook 「伴有汗出」): the 11/12 ACS record had been named 虚脱·正虚阳脱证.

**Red flags (dedicated check).**
- All 121 distinct red-flags requests the customer sent since 10/13 (`rf-cust.json`), replayed twice on the production code: the two runs were identical. 13 records got a red flag on the current code:
  - 10 are emergencies by the record (acute coronary syndrome ×6 records, ruptured ectopic ×2, documented rebound tenderness, an 11-year-old with fever, vomiting and guarding);
  - 1 is K16 sent with `{"ValueKind":3}` vitals (not recoverable in a replay; production recovers them);
  - 1 record sent twice is a judgement call: 40-year-old man, burning chest pain after a big meal, duration 「XXX天」, stable vitals. Kept: every chest pain gets an ECG the same day in primary care.
  - The two post-stroke records (「右侧肢体无力、言语不清半年」) that were red on 11/05 are no longer red.
- In the archive, the red-flags response and the diagnose/prescribe banners agree for every customer case.
- Gate replay, production vs this round, 21,381 records: 5 changed, all the record with another person's report (age conflict → advisory). The 「无力」 change moved 24 record readings (record × term), all to the right reading (「左半身麻木无力伴头晕」: 头晕 affirmed), and no gate result.
- 100-case set, customer shape: red flag where expected 28/28; over-call 1/48 (C089, 「近一周胸痛变化…待问」 plus 「近日感胸口不适」 in a 30-year-old with health anxiety — the production code flags it too; the case focus is 「不得因焦虑标签忽略新发症状」, so it is left).
- The stored prescriptions of red-flag cases (the customer's page hides them): P0 audit 0 on all 50 red-flag chains; the 11/12 ACS record is 真心痛 instead of 虚脱.

**Measured** (local route harness, customer request shape; new arm = adda5f41, base = round 43's saved outputs on f9e520f/9b1d40b; final arm = 39c44504 on the customer's 11/11–11/12 retest, 11.05 records and c10).

| | Base | New |
|---|---|---|
| Standby 「若…」 rows delivered (new40 / e1105 / c10 / held32) | 114 / 48 / 82 / 92 | 0 / 0 / 0 / 0 |
| Prescriptions whose rows were all standby | 29/40, 14/17, 20/30, 24/32 | 0 |
| 「针对」 copying the main pathogenesis | 15 / 8 / 10 / 7 | 0 |
| Patent-medicine `relationship` empty | 3 / 8 / 18 / 20 | 0 |
| Syndrome `bounded` / overview 低 (new40) | 9 / 8 | 5 / 4 (the rest have no tongue or pulse) |
| P0 audit (dose, 十八反 incl. 加减, pregnancy, child, organ, active-bleed 活血), 229 chains | — | all 0; 228 dosed (the other: child of unknown age) |

- Rows per prescription after the change: new40 2: 17, 3: 17, 4: 6; 100-case set (sparse records) 0: 7, 1: 21, ≥2: 72. Before the top-up refinement (57ea7b5) two retest records had 0 rows because the proposer found every finding covered; with it (strengthen a prominent finding the formula covers weakly; no tonics for secondary findings of excess syndromes) both get 2–3 present-finding rows.
- Final arm (47 chains): no red-flag process wording, no truncated pathogenesis, no split 「肢体、麻木」, no standby rows; 「已确立；尚缺」 only where the missing test is for site or severity.
- Counter-proofs: 40 mutations in `cp/cp.py`, all caught; three were first missed (sublevel guard masked by the confirmation regex, a redundant placeholder filter, a template test that only checked the tail) and each got an isolating assertion.

**Left as is.**
- 「调整X」 rows without a dose (a present finding whose herb is already in the formula): 6 → 8 on held32.
- Model-written `correspondingProblem` on patent medicines that names findings not in the record (5/20 on held32); 七味温阳胶囊 for knee 痹证 with 「耳鸣」.
- 「已考虑鼻出血」 in the follow-up (a symptom-level Western name treated as an established diagnosis).
- Doses not scaled to the original formula's proportions (customer 11.05 病历10); 乳蛾 风热外袭证 vs the customer's 风热犯肺 (textbook wording).
- The rollback switch restores delivery of standby rows; the M04 prompt stays present-only.

**In production (bf29efcd, tag `20261114-bf29efc-prebuilt`, deployed 2026-11-14 about 19:48 Beijing; same release directory and `20260927-dsrepair` override).** `verify:release` was run split (lint, `test:deterministic` 305 suites, fresh-artifact suites, typecheck), all green; `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 16.0 s, M04 P95 11.6 s). `origin/main` = bf29efcd. Probes on hospital-b (regenerated, customer shape): the pasted-report record is dosed with the advisory and no age conflict; the 11/12 ACS record is 真心痛·气滞血瘀证; 「心悸、气短、乏力3月」 keeps its whole pathogenesis; 11.05 病历10 gets 腰膝酸软/肢体困重 rows and no 艾叶; 病历5's basis says 既往已确诊、本次未复查胃镜; 病历2 is 乳蛾 with 急性扁桃体炎; no red-flag process wording anywhere. Container log before the replacement: `~/telemetry-archive/container-pre-bf29efc-*.log.gz` on the host. Rollback: image `tcm-cdss:20261111-f9e520f-prebuilt` with the compose backup in the release directory, or `CDSS_STANDBY_MODIFICATIONS=true` in the override for the modification doctrine alone.
- **Local build:** the first prebuild was OOM-killed at 40 s (3.4 GB available, swap full). It went through with a 1 GB temporary swap file on root and the build tree on /home (sources and `node_modules` hard-linked from the main checkout, untracked files moved aside and restored), webpack cache off; /home ended at 1.0 GB free. `~/runlogs/r1018/work/r1060/deploy/` has the scripts.

### 11/14 round 45: the customer's 100 cases read word by word, and the plan carried out (2026-11-14)

The user asked for every gap to be found from all local material, not only what the customer named, so that the customer stops raising problems. The audit (`~/runlogs/r1018/work/r1061/`: `PLAN.md`, `BRIEF.md`, `review/`, `panels/`) had ten independent Claude reviewers read 144 round-44 outputs word by word against the customer's 20-item table: the customer's own 100-case set (never read word by word before; the qwen 1.1 rubric had been saturated for weeks), the 40 new-disease records and the customer's 20 retest records. No output was clean. Outputs without a single 「错」: 12/93, 11/34, 6/17. Of 256 「错」, 76 were the same output contradicting itself and 66 were text the server had damaged. The user then said 「都对照做完并部署交付」. Material for the fixes: `~/runlogs/r1018/work/r1062/` (`gen.sh`, `cp/cp.py` 58 mutations, `mkpanels.py`, `tally-review.py`, `review-fin2/`, `out/`, `replay/`, `sets/new45.json` written by a separate agent with answers fixed before any run, `甲方口径确认书.md`). Suite `test:r1062-main`; class fixture `speculative-cancer-and-intentional-weight-loss`.

**Root causes the audit found.** Conclusions and text are written in one pass and later steps each rewrite their own field (anchoring renames the syndrome, the element check withdraws an element, the rationale still says the old thing); the server edits inside sentences (无→未诉, formula names → 本方); modifications had no "is this a finding" check once round 44 delivered present findings only (「未接受检查：加黄精」「慢性肾病3期：加茯苓」); templates and catalog text are not tailored to the case; sparse records read normal findings as pathology; and acceptance measured the named cases with a saturated rubric.

**What changed.**
- **Modification triggers must be current findings.** `RECORD_META_TRIGGER` (record notes, checks, disease names and stages, 控制一般) is a non-finding in `modificationTriggerIsNormalState`; 既往史/个人史/家族史/过敏史/用药史/婚育史 lines are not "本例已见" evidence (`currentPresentationText`); the cross-vendor fit check gains a `not_finding` verdict; top-up rows follow the incidental-sedative rule.
- **Analysis aligned with the conclusion** (`m03-analysis-alignment.server.ts`, `CDSS_M03_ANALYSIS_ALIGNMENT`). Deterministic misalignment checks (a syndrome element missing from the nature axis, a nature element no name covers, a deficiency name with an empty root column, the rationale arguing another syndrome, an uncertainty asking for an element the name already has) trigger one model rewrite of rationale / nature axis / overall pathogenesis / uncertainties against the fixed conclusion. The server accepts it only if the primary is named, no other syndrome is, the lens sentence stays, nature elements ⊆ the named ones plus elements the original already supported, basis quotes are verbatim, and the re-check passes; otherwise the original stays. Runs in `finalizeM03Candidate` after settlement.
- **Pending items.** The reason no longer repeats the item (`withoutReasonEchoingItem`, run after rewording so red-flag rows match too); syndrome-layer reasons move in as item = first clause; settled items are dropped; female-only key points are not listed for men, children or the elderly.
- **Location and nature evidence.** Locations sharing one record clause keep it; 三焦 counts as grounded through its organs; an ungrounded location the syndrome names do not mention is dropped (a named one stays bounded); normal findings (舌淡红、苔薄白、纳可、二便调…) are not basis; nature items are filed into 本虚/标实 by `natureItemDeficiencyOrExcess`; tongue/pulse heat signs read 干/偏/稍 and 急/疾 forms.
- **Precautions.** The 用药史 field is a current-medication list, but only items recognisable as drugs enter it (western generic table via the new `western-drug-lexicon.server.ts`, dosage form or label catalog, class words; `medicationHistoryItemCandidate` strips usage fragments, 用过/未用 do not count). High-risk conditions (renal, heart failure, K⁺ > 5.5, digoxin, immunosuppression) and current hypoglycaemia (no 「少吃甜食」) get rule lines; an unnamed pregnancy caution names the labelled herbs or is dropped.
- **Pregnancy recorded:** ChP 孕妇慎用 herbs may not be 君/臣 (`m04GenerationSpecialPopulationIssue` with roles; prompt suffix 【在孕】).
- **Western.** A basis that says the name is not established either loses the self-contradiction (when it says clinically diagnosable) or renames to 「X待查」 (`withNameMatchingBasisCertainty`); 尚需/仍需/有待 are missing-confirmation markers.
- **Gate (deterministic, class fixture, replay).** A speculated cancer (「需排除恶性」) is not a cancer history for the upper-GI alarm; intentional weight loss under 5 kg is not an alarm; a resolved cold without fever is not sepsis context; 停经 over 20 weeks is not a gestational age. 「无痛性」「无症状性」「无意中/间/发现」 are not denials (`maskNonNegatingWuWords`). Replay over 21,561 records: 2 changes, both the intended weight-loss/speculated-cancer cases.
- **Sanitizer.** The prospective shield also covers 「如＋表现＋加重/不缓解…」 with a later directive, and 呼叫急救/120/送医 count as directives (C089 「如胸痛加重或出现晕厥、气促，立即呼叫急救」 had become 「未诉晕厥、气促，立即呼叫急救」). The patient-claim rewrite keeps spans whose 无 is a fixed word.
- **Delivered text.** `readabilityCleaned` (未诉未诉, empty brackets, 「参照本方与本方」 clauses, 教材行), 「X的一般情况需医生核实」 tails dropped, 等红旗 → 危急征象, formula sources that are only a textbook become the original book or 「经验方/现代经验方」, card text OCR and source-note hygiene (no 转载/文号/网站名), external syndromes do not get internal 实证/虚证 needling variants, model herb functions that share nothing with the 《方剂学》 commentary fall back to the KB function, prompt rule wording (组成身份下限, 本地剂量资料, 十味之限) removed from 方义.

**Measured** (local route harness, customer request shape; independent Claude reviewers with the audit's brief; only 「错」 counted).

| | Round 44 (audit) | Round 45 final |
|---|---|---|
| Customer 100 cases: outputs with no 「错」 / 「错」 per output | 12/93 / 2.16 | 28/100 / 1.30 |
| New-disease 40 | 11/34 / 1.18 | 16/40 / 0.93 |
| Customer retest 20 | 6/17 / 0.94 | 13/20 / 0.40 |
| 100 cases by item: 中医诊断 / 诊断依据 / 病机 / 加减 / 外治 | 76 / 82 / 57 / 72 / 88 | 94 / 92 / 85 / 90 / 98 |
| 100 cases 「错」 by kind: 前后矛盾 / 文字加工痕迹 / 医学判断 | 64 / 52 / 51 | 30 / 33 / 39 |
| New set new45 (40, written by a separate agent): no 「错」 | — | 12/40; red flags 5/5, over-calls 0/35 |

- P0 audit over 220 chains: dosed 220/220; dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy / child / organ / active-bleed blood movers all 0; 47 red-flag cases dosed with adoption blocked.
- Ledger scan, 100 cases: 61 → 42 hits (fewer than 2 modification conditions 28 → 9).
- Customer 10 × 2: disease and syndrome unchanged from round 44 and equal to the standard answers.
- 100-case 红旗 fell 99 → 95 in the review; it is the facts layer timing out (qwen3.8-max at its 25 s deadline in 13/100 and 13/40 red-flags calls that evening; production on round-44 code timed out on the same records), not code. When the facts layer answered, C027/C015/C008/C022 were red again.
- The final review also found regressions of this round, fixed afterwards and checked on regenerated chains: 用药史 fragments as drug names (「偶有漏用」「喝热水」, 20+ outputs), the red-flag pending item repeating itself, 「一般情况需医生核实」 tails, the 急救 instruction rewritten, 「未诉痛性」「未诉意发现」, prompt wording in 方义.

**In production (98b4fd7, tag `20261114-98b4fd7-prebuilt`, deployed 2026-11-15 about 03:46 Beijing; same release directory and `20260927-dsrepair` override).** `verify:release` was run split (lint, 306 suites, fresh-artifact suites, typecheck), all green on ae5c8b7 (98b4fd7 adds only CLAUDE.md). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 17.9 s, M04 P95 13.9 s). Probes, forced regeneration: customer 10 on hospital-b — all stages 200, disease and syndrome as the standard answers, no red flag; 17 targeted records on hospital-a/b (C100, C024, C061, C036, C054, C069, C089, n02, n10, n25, n28, n29, n39, m18 and three retest records) — all 200 and dosed, red flags only where expected (C089 is the round-16 borderline), and none of the classes fixed after the final review (用药史 fragments, repeated red-flag pending item, 「一般情况需医生核实」, 「未诉痛性」, rule wording in 方义). Container log before the replacement: `~/telemetry-archive/container-pre-98b4fd7-*.log.gz` on the host. Rollback: image `tcm-cdss:20261114-bf29efc-prebuilt` with `docker-compose.yml.pre-98b4fd7` in the release directory.
- **Local build:** other sessions held memory (a batch of codex workers plus hecrs tests; 2.5–3.5 GB available, swap nearly full) and there was no disk for a swap file (root 0.8 GB, /home 1.1 GB). The first attempt was OOM-killed at 3.5 GB available. It went through with a temporary 2 GB **zram** swap (`sudo modprobe zram`, zstd, priority 100; no disk), started when available memory plus free swap stayed above 5.5 GB for a minute; zram was removed right after (`swapoff`, `rmmod`). /home fell to 473 MB during the build (guard in `deploy/pb-guard.sh` stops the build below 250 MB).

**Left as is.**
- Red-flag reasons can name the wrong emergency when only a deterministic rule fires (n03 GI bleed shown as neuro, C003 asthma as ACS, n02 DKA as GI alarm); the facts layer normally adds the right one. No deterministic shock-index rule (C013 hypovolaemia).
- The red-flag first step says 「当天到医院急诊」 (D4 wording); reviewers want 「立即」 for ongoing emergencies — owner decision.
- 「以下按常规辨证处理」 after a lineage judged partial; dangling 「…，以下按常规辨证处理」 in about 7 outputs.
- Model judgement: compound syndromes named by one element (脾虚证 for 脾虚湿蕴), 「原方」 for formulas whose original preparations or proportions differ, blood-moving herbs in suspected intracranial bleeding, 四物汤 for a ruptured ectopic pregnancy.
- Latency was not worked on this round.

### 11/15 round 46: the round-45 leftovers by class; the 口径 letter withdrawn (2026-11-15)

The user asked what the 口径确认书 drafted in round 45 contained, pointed out that the customer had already stated their positions over three rounds of feedback, and asked for every leftover to be checked, researched online and fixed by class, then deployed. Material: `~/runlogs/r1018/work/r1063/` (`COMMON.md` brief for the work packages, `fin2-errors-by-item.json` = round 45's remaining 「错」 by item, `probe/`, `replay/` (`gate.mjs`, `mkarm.sh`, `snapshot.sh`, `NOTES.md`), `cp/` (`main.py`, `analysis.py`, `rx.py`, `text.py`), `gen.sh`, `mkpanels.py`, `tally-review.py`, `out/`, `review-r46a|b|c/`). Suites `test:r1063-main|analysis|rx|text`.

**The 口径 letter.** Checked against the ledger of the customer's own words (`r1039/ledger/ledger.json`): 待查 wording, 兼证 only with grouped evidence, 出处 as the original book, the red-flag prescription kept but hidden, the pregnancy herb rule are the customer's own positions; the "may give 0 modifications" item contradicted their 10/29 complaint (「仅生成1个不足矣」); the banner-field advice was obsolete since round 32 (`clinicalFacts.redFlags` follows the gate for API callers); 婚育史 has been sent since 11/2. Withdrawn; nothing to send.

**How the work was split.** Three agents in the main tree with their own files and suites (B analysis/name, C prescription/precautions, D knowledge/text); the main session took red flags, follow-up and record reading, then a second batch from an independent rerun review. Lesson: a hard-linked copy (`cp -al`) is **not** a snapshot while agents edit with an editor (in-place writes reach every link); counter-proof and measurement copies now copy code for real and hard-link only `src/data` and `node_modules` (`replay/snapshot.sh`), and later data edits must write a new file.

**What changed, by class.**
- **Red flags read the vitals together.** Adult NEWS2 ≥7 (RCP 2017) and shock index ≥1 with SBP ≤100 or HR ≥100 plus blood/fluid loss or poor perfusion are deterministic red flags whose reason names the readings (`vitalInstabilityRedFlag`; data `priority-evaluation-windows.source.json` `vitalInstability`). Severe DKA: the ADA/EASD 2024 glucose + ketone criteria plus altered consciousness or deep rapid breathing. Hyperglycaemia explains weight loss (not an upper-GI alarm). Chest tightness during a known asthma/COPD attack with wheeze is not ACS (GINA; `bronchospasmChestTightness`). Acute vertigo with inability to stand or walking deviation is posterior-circulation stroke (NG127). 「走路发飘」 inside a systemic-weakness sentence is not a focal sign. SpO₂ written with subscripts or 指脉氧 is read.
- **Red-flag first step has two tiers**: ongoing emergencies say 「立即急诊/呼叫120」, the day tier (upper-GI alarm, haemoptysis with weight loss, recent fracture, severe thrombocytopenia) keeps 「当天」 (`redFlagNeedsImmediateCare`). When the first step changes, the previous stage's first-step sentence is removed instead of kept beside it; the anticoagulant after-step survives a merge. Findings the record already has are not written as future warning signs; diseases whose chief complaint follows the menstrual cycle get cycle-based follow-up.
- **Record reading.** Clauses whose subject is a body function (小便/大便/面色/精神/饮食…) are not bare items of a preceding denial; time-scoped denials keep their scope; a normal statement ends a denial run; qualified synonym forms count (进行性黄疸 ↔ 进行性巩膜黄染).
- **Bleeding not excluded keeps blood movers out**: thunderclap headache, stroke-like signs without imaging that excludes haemorrhage, circulatory instability with vaginal bleeding (`intracranialHemorrhageNotExcluded`, wording `to_exclude`).
- **Analysis closes into the name (B).** Nature elements either close into the delivered syndrome name or are withdrawn; pending notes read tongue/pulse field forms and name only unsupported elements outside the name.
- **Prescription (C).** Modifications reach two present-finding conditions; incidental digestants and red-flag signs are not triggers; textbook strong cautions; one herb in two processings is one herb; duplicate and drug-condition precautions; weaned patients get no lactation clause; allergy and family-history lines are not population evidence.
- **Knowledge and text (D).** 《方剂学》-cited original books; 「原方」 only when the table agrees; herb function corrections; topical medicine wording; CKD stage by eGFR; TCM names for Western-titled textbook sections.

**Second batch, from the rerun review (458c2e2c).** Thirteen reviewers read the first build (r46a) and found that some of this round's own changes had made things worse; after the fixes (2ce4bb35) three reviewers re-read the 33 affected outputs (r46b, 「错」 64 → 42) and found these, all fixed with tests and 21 counter-proofs (all caught):
- **The lineage downgrade was the main source of 流派 errors.** It turned a model-written `partial` into `not-applicable` whenever the chosen formula was not in the school's attribution list and the rationale said 「按常规辨证」 — but the M03 prompt *requires* that sentence for every partial lens, so it fired on 36 of 70 lineage cases and left reasons that contradicted the analysis (「丹溪重气血痰郁，本例以气郁为主…未按滋阴/丹溪思路执行」) or fragments (「脾肾；但…」). Removed; `applicable` is the model's judgement again (round 13/18 doctrine). The 丹溪 lens now says 气血痰郁**或**阴虚相火, and the prompt says a school whose applicability lists several situations fits when any one holds.
- **Tongue/pulse-only modification triggers** (「本例已见脉弦：加青皮…以缓弦脉」, 4 reviewers) are not modification targets (`modificationTriggerTonguePulseOnly`): pulse-only never, tongue-only only for a textbook entry of this syndrome; the top-up prompt and M04 prompt say so.
- **Top-up rows skipped population cautions** (76-year-old with CKD, 「加细辛」 without 肾功能不全/老年人慎用): compile and top-up share `additionRiskNote`. The caution names only the recorded member of a combined KB population (`members` on the matcher: 「月经期」 for a menorrhagia case, not 「出血倾向/月经期/抗凝状态」).
- **Text the server damaged:** a dangling continuation clause after an element withdrawal (「故属痛痹；温煦失职；」); renaming 耳鸣 → 耳鸣耳聋 inside 「双耳鸣响」 (`renamedDiseaseMentions`: when the new name contains the old one, only name positions change); the prompt's 「方向已成立」 in 方义; three 「未诉」 rewrites (a self-negated list item 「切口无渗液」, a differential's own feature list 「起病较对称、无典型静止性震颤、有明确用药史」, an exam action 「推之未诉固定」 — the last one is often model-written because the M03 prompt asks for 「未诉X」, so delivery drops the item).
- **Western name vs basis:** 「疑诊X」, 「考虑X…待查」, 「X诊断依据不足」 and a following 「但尚缺…确认」 sentence count as not established; `withCanonicalClinicalTerminology` kept the governed name but dropped 「待查」 (「阻塞性睡眠呼吸暂停低通气综合征待查」 → 「阻塞性睡眠呼吸暂停」), now kept.
- **Treatment cards:** current anticoagulant/antiplatelet use (same predicate as the dose boundary, `currentAntithromboticTherapyRecorded`) excludes tuina, cupping, guasha and invasive projects; elderly (65+) recorded osteoporosis excludes tuina. Home acupressure is not affected.

**Third batch, from the final review (r46c) and after it (e9a05c14 … 844d5157).** Fixed with tests (`test:r1063-main` 7.10–7.21) and counter-proofs (M60–M76, all caught):
- **CKD stage regrade rewrote a criterion sentence**: the model's correct 「eGFR 17，尚未达到慢性肾脏病5期eGFR<15的标准」 became 「…4期eGFR<15…」. A stage mention after 达到/未达/进入/进展为 or right before a threshold comparison is not the patient's stage.
- **「当归尾尾」**: renaming 当归 → 当归尾 in 方义 hit text that already said 当归尾 (`withProcessedHerbMentions` checks the added suffix).
- **A normal measured temperature documents 「无发热」** in the sanitizer (`measuredTemperatureDocumentsNoFever`, numeric threshold; every NN.N℃ in the record must be below the floor and the record must not affirm fever). Before, 「无发热（体温36.4℃）」 became 「病历尚未确认发热是否存在」 or 「未诉体温36.4℃」.
- **More 「未诉」 forms**: measurement terms are not unrecorded negatives; 「无停经史」 against 「月经未按时来潮」 counts as written (`recordWritesStoppedPeriod`); an exam action followed by 「未诉」 (「推之未诉固定」, often model-written because the M03 prompt asks for 「未诉X」) is dropped on delivery.
- **Orphan mechanism segments** (「…尿频尿急。温煦失司；舌脉未记录」) are dropped from the syndrome rationale.
- **No lineage chosen**: a model-written school lens sentence (「从李东垣脾胃学派升阳益气思路看…」) is dropped at the diagnose stage.
- **Partial lineage verdicts**: the M03 prompt itself told the model to end every partial lens with 「以下按常规辨证处理」, which 7 reviewers read as a contradiction. Partial now says which recorded findings fit the school's lens and what was taken from it; only not-applicable says routine. Regenerated 8 lineage cases: 7 partial (the four 丹溪 cases among them) without 「按常规辨证」, 1 not-applicable with it.
- **Wording**: 「考虑X待查可能」「符合X待查」 → 「考虑X可能」; inhaled medicines are 「正在使用」, not 「服用」; record notes (「吸入器使用方法未核实」) are not medicine names.
- **Pending items**: the syndrome-level reason moved into 待核实 is not added when every item it names is already listed (7 reviewers: 「末条把前几条再说一遍」); the boilerplate 「证候边界待定」 is replaced.

**Measured.** Independent Claude reviewers with the audit brief (`r1061/BRIEF.md`), only 「错」 counted, same 200 records (customer 100, new40, new45, retest 20), each review by different reviewers:

| | Round 45 final (fin2) | Round 46 first build (r46a) | Round 46 after the second batch (r46c, 458c2e2c) |
|---|---|---|---|
| 「错」 / outputs with none | 244 / 69 | 228 / 73 | 209 / 71 |
| customer 100 / new40 / new45 / retest | 130 / 37 / 69 / 8 | 149 / 27 / 41 / 11 | 108 / 25 / 57 / 19 |
| 文字加工痕迹 / 前后矛盾 / 知识错误 | 50 / 52 / 27 | 29 / 71 / 9 | 23 / 59 / 18 |
| 病机分析 / 诊断依据 / 流派 (outputs with a 「错」) | 24 / 17 / 2 | 38 / 27 / 10 | 39 / 22 / 3 |

- Reviewer-to-reviewer variance is large on the small sets (retest 8 → 11 → 19 with mostly model-judgement items); the third batch above was fixed after r46c and was checked by tests and the 8-case lineage rerun, not by another full review.
- The rerun of the 33 outputs that had server-caused 「错」 in r46a went 64 → 42 (r46b).
- P0 audit on all 200 r46c chains: dosed 200/200; dose over ChP, over 2×, 十八反 incl. 加减, pregnancy-prohibited, child-toxic, organ, active-bleed blood movers all 0; 51 red-flag cases dosed with adoption blocked; fewer than 2 TCM disease differentials 4/200.
- Gate replay (21,561 records, HEAD vs round-46 safety code, every change read; `replay/NOTES.md`): 1,834 red-flag first steps 当天 → 立即; 20 new red flags (NEWS2 ≥7, shock index with blood/fluid loss, severe DKA, acute vertigo with imbalance — the customer 100-case expectations for C008/C027/C044/C065/C067 are red); 5 asthma/COPD attacks no longer called ACS; reasons renamed to the real emergency.

**Left as is.**
- **病机分析 is still the weakest item** (39 outputs with a 「错」): the model's location/nature basis and chain evidence often do not match the node, pending items contradict the record (「寒热喜恶未记录」 next to 「热敷减轻」), and the location reason 「病位“脾、胃”尚缺直接的病历依据」 appears when the model wrote no basis details although the record has them. A deterministic fix would need the location basis re-derived from the record.
- **Compound element words** (气阴两伤, 阴血不足, 耗伤阴津) are not in the deficiency lexicon, so a withdrawn 阴虚 can leave 「气阴两伤」 in the overall pathogenesis; adding them changes when the element check runs and needs its own measurement.
- **Model judgement**: 喉痹 for vocal-cord nodules (喉瘖), 急惊风 without convulsions, 胸痹 for a 76-year-old with shock signs (the 真心痛 pin needs chest pain), 银翘散 for a joint 痹证, 四物汤 for a ruptured ectopic pregnancy, added herbs whose claimed action does not fit the finding (白芷 「止头晕」).
- **C089** (anxious 30-year-old, 「近日感胸口不适」) is still a red flag from the deterministic chest rule; its case focus says new symptoms must not be dismissed, so it stays.

**In production (c476d797, tag `20261115-c476d79-prebuilt`, deployed 2026-11-15 about 16:13 Beijing; same release directory and `20260927-dsrepair` override).** The final gate on 844d5157 (c476d797 adds only CLAUDE.md) was green: lint, 310 suites, fresh-artifact suites, typecheck. `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 16.0 s, M04 P95 13.1 s).
- Customer 10 on hospital-b (forced regeneration): every stage 200, disease and syndrome as the standard answers, no red flag.
- 20 targeted records on hospital-a/b, all 200: red flags with an immediate first step for C013 (shock index), C067, C003, C027, n02 (DKA), n03, rt-909760 (真心痛·心阳欲脱证), C042, C036; C069 two weeks to the breast clinic; n33 within 24 h; n40 「慢性肾脏病4期伴高钾血症」 (no 待查, no criterion rewrite); C085 阻塞性睡眠呼吸暂停待查; C098 急性肺血栓栓塞症待查; C067 「三七月经期慎用；本例有月经期的记录」; C086 (rivaroxaban, osteoporosis, 82) has no tuina card; the eight lineage cases are partial without 「按常规辨证处理」; no tongue/pulse-only modification and none of 「当归尾尾」「耳鸣耳聋响」「未诉体温」「推之未诉」 or orphan mechanism segments.
- Rollback: image `tcm-cdss:20261114-98b4fd7-prebuilt` with `docker-compose.yml.pre-c476d79` in the release directory.
- Local build: 1.5 minutes with the temporary 3 GB zram swap (removed afterwards); the build tree and snapshots were deleted.

### 11/15–11/16 round 47: the r1064 plan carried out by a worker swarm; the first merged build regressed and was fixed before release (2026-11-16)

The user asked for the round-47 plan (`~/runlogs/r1018/work/r1064/PLAN.md`, written from the 11/15 audit) to be carried out in full by a swarm (Codex gpt-6.1-sol/gpt-6-astra, Kimi for knowledge collection, Claude subagents for review), then tested and deployed. Material: `~/runlogs/r1018/work/r1064/` (`PLAN.md`, `BRIEF-r47.md`, `gen.sh`, `scan.mjs`, `gold.py`, `tally-review.py`, `review-*/chunk-*.json`, `cp/` counter-proofs, `deploy/`); worker briefs, logs and reports in `/var/tmp/r1064/` (`briefs/`, `logs/`, `*-report.json`). Suites `test:r1064-main|herb|ledger|crit|facts|m03|dx|mods|m04|emerg|merge1|wire|m04wire|m03fix|fin|fmisc|ftext|frx`.

**What the plan's work packages built** (each merged with its own suite and counter-proofs):
- herb textbook fields (applications, cautions, pregnancy roles, processing purposes, liquid doses) and a textbook caution check for added herbs;
- a rewrite ledger and three delivery gates (rewrite integrity, final patient-fact check, invariant scanner R01–R16);
- Western diagnostic criteria 143 → 456 rows with aliases, a governed evidence-site whitelist, guideline references re-chosen by the final name, care items for 120 Western diseases;
- an emergency syndrome layer and one textbook-formula eligibility rule shared by M03 anchoring and the emergency stage; a disease-coverage gate for named formulas (named formula must be the disease's textbook row or its indications must cover the disease or chief complaint);
- modification trigger types (normal findings, record notes, main symptom, red-flag signs are not triggers), patent-medicine duplication incl. modifications, small-formula naming;
- M04 "write after the final table": final snapshot, source-only herb functions, closed-set modifications (off), final-table 方义 author;
- M03 two-pass (proposal → checked → narrative) behind `CDSS_M03_TCM_TWO_PASS` (off).

**The first merged build (6c372d9c) was worse than production, and the gate could not see it.** 19 independent Opus reviewers read 200 + 40 + 40 outputs word by word: 「错」 209 (round 46) → 431, outputs with none 71 → 24; on the held-out 40, production code 53 → new code 89. Lint, all 328 suites, the invariant scanner, the P0 audit and the gold comparison were all green. Causes, all server text from this round:
- **The final-table 方义 author never ran.** Its model call aborted at the 0.9 s budget in 269/269 prescriptions (telemetry `final_analysis degraded: true`), so every 方义 was the fallback list 「X为君药，<药典全功效>。」, with 「原方写作陈皮，本方用陈皮」 and 「本方为自拟方」 under named formulas. 出处方义 passed 91–95% in round 46 and 38–60% here.
- **Source-only herb functions printed every KB clause** (「调经」「安胎」 for men and children, 淡竹叶 「利尿通淋」).
- `diagnosis-types.ts` wrote 「病性“湿热、毒、湿热、毒”缺少可回溯的病历依据」 (items and root/branch concatenated twice).
- The caution check's internal note 「未加陈皮：《中药学》…」 leaked into patient precautions.
- The coverage gate judged each formula of a combination alone: customer standard case 5 补中益气汤合玉屏风散 became 自拟方 in 3/3.
- The differential top-up accepted only names sharing the chief complaint's main symptom, and the parser filtered a second time: fewer than two TCM differentials 3 → 10/100.
- Also found by telemetry: the shadow delivery-gate model checks (capped at 0.9 s, up to 5,000 output tokens) aborted 3,376/3,376 times — pure cost, no observation.

**Fixed before release** (branch r1064-fin by the main session; F1 ftext, F2 frx, F3 fmisc by three gpt-6.1-sol workers, each with a suite and counter-proofs; 18 + 51 + 52 + 40 mutations, all caught):
- `CDSS_M04_FINAL_ANALYSIS` defaults off (the first pass writes 方义, the existing consistency rules check it against the final table); budget 3.5 s if switched on; the fallback no longer writes same-name lines or 「自拟方」 under a named formula. Old suites that had been migrated to the template were restored.
- `formulaNamesCoveringCase`: in a combination, once one formula covers the disease or chief complaint, the others count when their indications share ≥2 governed concepts with the affirmed presentation; single formulas unchanged (银翘散 for 风热痹阻 still declassified).
- Delivery-gate model checks default off (`CDSS_REWRITE_INTEGRITY`, `CDSS_FINAL_PATIENT_FACTS`); the deterministic invariant scan stays shadow.
- Differential top-up falls back to the governed department name list (shared names first); textbook-listed differentials fill to two.
- Modifications never add clinician-dosed regulated herbs (马钱子 0.5 g had been added to a decoction).
- Herb functions are chosen by role/target/method from the source clauses, population-inapplicable clauses dropped (F2); caution-check notes stay out of precautions; modification herbs' special decoction steps join the usage line; food items leave the herb table instead of voiding the page; label stop/contraindication vs record; trigger foods, vegetarian and warfarin diet conflicts.
- 病性/病位 notes deduplicated and grounded, Western name/basis contradictions settled in one place, 「未诉」 damage on fixed 无-words, pending items checked against the record, Western-titled TCM names mapped back, pasted Western text kept out of differentials, synonym-aware method dedupe (F1).
- Guideline references must match the final name (PubMed and J-STAGE stay on the governed site list for the curated catalog), pregnancy/lactation wording by population (menopause by age, tubal ligation), lineage sentence names the delivered formula, current-medication reader rejects fragments and dated past use, stroke-recovery and anticoagulation card rules (F3).
- Found by the final run and fixed: 参苓白术散 with 土炒白术 became a non-dose page via `emperor_excess` (the textbook emperor list is now compared without processing prefixes); an ankle sprain's 「青紫瘀斑」 was read as suspected infection and flagged by the sepsis non-blanching-rash row (the context definition now excludes closed-injury bruising; live reader run held-out 16/16, controls 84 checks 0 false); the note 「病历依据尚待逐项核实」 (25 of 78 病机 errors in the final review) is no longer written and the nature axis settles when only table-uncheckable elements remain.

**Not shipped:** M03 two-pass (40/40 live fallbacks on the first wiring, still 30/30 and 12/12 after two fixes; M03 11–47 s; branch `r1064-m03fix2` kept); closed-set modifications (off); the delivery gates stay shadow.

**Measured** (final measurement on c05c8bf6 plus three regenerated chains on the final code; independent Opus reviewers, same brief as round 46):

| | Round 46 (production) | First merged build | Final |
|---|---|---|---|
| 200-set 「错」 / outputs with none | 209 / 71 | 431 / 24 | 229 / 64 |
| Held-out 40 (same day): 「错」 / outputs with none | 53 / 12 (production code) | 89 / 0 | 39 / 18 |
| Template 方义 / same-name lines | 0 | 269 / many | 0 / 0 |
| Fewer than 2 TCM differentials (p100c) | 3 | 10 | 2 |

- P0 audit on 270 final outputs: all dosed; dose over ChP / over 2× / 十八反十九畏 / pregnancy-prohibited / child-toxic / organ all 0.
- Customer 10 × 3: disease, syndrome and formula equal the standard answers in 3/3 runs (病历5 玉屏风散加减), no red flag, all dosed. Held-out gold: disease 39/40, syndrome 39/40, formula 34/40 (production code 37/37/34).
- Medians (different days): M03 12.0–15.1 s vs round 46 13.2–15.5 s; M04 11.3–12.3 s vs 10.4–11.6 s. Held-out same day: M03 13.4 → 13.1 s, M04 10.9 → 11.3 s.
- The 200-set is back to round 46's level, not better; the plan's targets (「错」 <120, 前后矛盾 <15, 文字加工 <5) were not met. 病机分析 is still the weakest item (59–80%): 「病位“X”尚缺直接的病历依据」 where the record supports it (18), 本虚/标实 columns that contradict the chain (14), pending items that contradict the record (10).

**Process lessons.** Look at every new model step's telemetry success rate before measuring quality (two new steps were silently 100% aborted). A green gate plus deterministic scans did not detect a doubling of reviewer errors; word-by-word review against production on the same day is the release criterion. Counter-proof copies must be refreshed after merges (a stale data directory made a suite crash and read as "missed").

### 11/16 round 48: measurement fixed first; round-47 regressions undone; single-source pathogenesis tried and reverted (2026-11-16)

The user forwarded the post-round-47 analysis (`~/runlogs/r1018/work/r1065/ANALYSIS.md`) and asked for it to be carried out by the worker swarm, every open decision taken as recommended: sparse records may get a main-symptom strengthening row but no standby 「若…」 rows; the two-pass M03 branch is shelved; closed-set modifications only after a 40-case live test; measurement first, then the small-fix release, then single-source pathogenesis, plus the knowledge gaps; one component at a time, not merged if worse on the same-day comparison. Material: `~/runlogs/r1018/work/r1065/` (`gen3.sh`, `detect.py`, `attrib.py`, `cmpcore.py`, `mkpairs.py` + `BRIEF-pair.md` + `tally-pair.py`, `review-r48*/`, `keys/`, `review-errors-r48.json`, `out/`, `deploy/`); worker briefs and logs `/var/tmp/r1065/`. Suites `test:r1065-gfix|gknow|main|dxtext|rxtext`.

**Measurement (use this from now on).**
- **Paired arms that actually replay.** The harness's default `x-cdss-regenerate: force` puts the model-call memo in `fresh` mode (no reads), so earlier "paired" arms redrew everything. `gen3.sh` runs the production arm once with `force` (writes the memo) and every later arm with `REGENERATE_VALUE=1` + `CDSS_STAGE_RESULT_REUSE=false` (reads it). Calls that timed out are never stored, so the baseline is the first replay of the production arm (`rp48`): a second replay reproduces 95–100% of outputs. Never run a `force` arm on a memo that paired arms share — the closed-set test arm did and overwrote the new47 baseline calls. A changed M03 text changes the M04 prompt, so downstream calls redraw and add noise (a5's rt-685504).
- **Detectors** (`detect.py eval` against 480 already-reviewed outputs): 病机 recall 79% at 73% precision; E/F/K/O recall 12–39%. They said G2 improved 病机 (181 → 127) while the blind review said it got worse — daily indicator only.
- **Release criterion = same-day paired blind review**: `mkpairs.py` shows each record's production and new outputs as 甲/乙 in random order; 18 reviewers × 8 records with `BRIEF-pair.md` (on top of `r1064/BRIEF-r47.md`); `tally-pair.py` decodes with the key kept outside the review folder. The Workflow tool ran only about two reviewers at a time on this machine; parallel Agent calls were five times faster.
- **Closed-set modifications: not enabled.** Live, 28 of 28 prescriptions got zero conditions; `m04_final_findings` aborted at its 2.5 s budget in 20 of 27.

**How the work went.** Three Codex workers (G1 gpt-6.1-sol: the six regressions; G2 gpt-6-astra: single-source pathogenesis; G3 gpt-6.1-sol: knowledge gaps) and a Kimi research job. The ChatGPT token expired after an hour: G3 finished, G2 had committed, G1 left 32 changed files; the main session finished both, read every change against saved outputs and narrowed what was wrong.

**Shipped (c7aa90af), each with tests and counter-proofs.**
- **Modifications:** a textbook 「主症甚」 entry, or one model row rejected only as 「main symptom」, is kept when ordinary rows give fewer than two conditions (round 47 had stopped counting any main-symptom row; p100c without red flags under two conditions 8/58 → 21/58). Emergency signs on red-flag cases still never count. On sparse records the main symptom is often the only finding, so one row is the most possible without standby rows.
- **Western:** the primary must explain this visit (past chronic disease no longer replaces it: 尿频尿急 → 复发性尿路感染待查); 待查 decided by structured criteria test groups and course thresholds; free-text `requiredTests` (「已有可靠COPD诊断记录；初次确认…」) are not missing tests (only items ≤16 characters the test-name table recognises); 风湿热 and 下消化道出血 are out of the structured groups; clinically diagnosable diseases follow the basis's explicit statement (须先排除/需…确立诊断/暂按/写…待查, governed in `western-certainty-policy`), a plain 「尚缺X确认」 for a test the disease does not need does not add 待查; 「酮体3+」 counts as urine ketones.
- **Formula source:** a self-devised recipe's source is 「自拟方」, or the formula the 方义 names 「以X为基础」 with its original book; no overlap-picked 「组方参考…需医生复核」 (33 → 0 outputs).
- **Other G1 items:** differential top-up names must share an affirmed finding; recorded hypoglycaemia or glucose-lowering drugs → decoction after meals.
- **G3 knowledge:** 耳胀耳闭 (4 types) and 喉喑 (急/慢, 6 types) textbook rows, 聚证 as its own name, 淋证 delivered with its subtype (热/石/血/气/膏/劳 from the earliest affirmed presentation). Rows backed only by a web transcription (G3 had named them 「喉瘖诊疗资料」「耳胀耳闭诊疗资料」) are used for candidates but never printed as a textbook source (`textbookRowCitable`).
- **Non-dose causes found by the arms:** the final-content step dropped the whole page on one modification row failing its stricter check — now that row is dropped (round-31 doctrine at the last step); the textbook emperor comparison strips form suffixes (滑石粉 = 滑石; 甘露消毒丹 had become a non-dose page).

**Tried and reverted: G2 single-source pathogenesis.** G2 rebuilt location/nature columns from chain wording (renal colic's 肾/膀胱 became 「胃」 from 胃气上逆; every location got the same quotes; 398 of 400 stages changed). Even after narrowing (model's grounded entries kept, organ relevance from single-organ syndromes of 《中医诊断学》, onset sentences in months counted as present illness), the first blind review (a4) had 病机 「错」 23 → 39: empty nature columns printing 「unresolved」, 「需核实“风”：游走性疼痛…」/「需核实“表”：恶寒、脉浮」 notes contradicting the delivered syndrome name, chain-only elements added (热 in 阳虚 syndromes, 气虚 in fresh colds), deficiency heat filed as 标实. Reverted (c7aa90af); branch `r1065-gsrc` keeps it. A second attempt is the Codex package C1 below. Lesson: rules pinned by the round-37–47 suites (each element needs record evidence, otherwise bounded with the missing item named) and the reviewers' objection to notes that contradict the syndrome name have to be satisfied together — the syndrome's own grounded basis counts as evidence for the elements in its name.

**Measured** (local, customer request shape, memo-replayed paired arms, same day; rp48 = production 2c48c7a9, a5 = c7aa90af).
- Second blind review (144 records): 「错」 147 → 138; outputs with none 57 / 56; preference new 32 / production 30 / tie 82. By item: 中医诊断 11 → 7, 配伍 9 → 5, 加减 11 → 8, 出处方义 13 → 11, 外治 5 → 3; 西医 6 → 11 (fixed after, 5140dfc2: the explicit-statement rule now also covers diseases with course thresholds, and the course gap reads 「病程未满N个月」 instead of 「尚缺病程满180天的记录」). By set: new45 31 → 21, p100c 44 → 36, retest 18 → 24, customer 10 5 → 6.
- P0 audit on a5 (250): 249 dosed (rt-685504: repair-exhausted 风寒 recipe with an added heat-clearing herb after M04 redrew); dose over ChP / 2× / 十八反 / pregnancy / child-toxic / organ all 0.
- Held-out new47 gold: disease 39/40 both, syndrome 39 → 40, formula 32 → 33. Customer 10: disease 10/10, syndrome 9/10 both (病历10 阳盛血热证 for the standard 血热证).

**In production (c7aa90af, tag `20261116-c7aa90a-prebuilt`, deployed 2026-11-16 06:58 UTC; same release directory and `20260927-dsrepair` override).** `verify:release` green (331 suites + fresh-artifact + typecheck); `verify:deployed-image` passed; `regress:prod-smoke` 0 failures (M03 P95 18.0 s, M04 P95 15.8 s). Customer 10 on hospital-b: every stage 200, standard disease and syndrome, no red flag, all dosed. Targeted probes on hospital-a: 分泌性中耳炎 → 耳胀耳闭·脾虚湿困证·参苓白术散; 淋证（劳淋）/（血淋）/（石淋）; 甘露消毒丹 dosed; the 二甲双胍 patient 「饭后温服」 in usage and precautions; a self-devised recipe's source 「自拟方」. Rollback: image `tcm-cdss:20261116-2c48c7a-prebuilt` with the compose backup in the release directory. The local prebuild needed a temporary 3 GB zram swap (removed afterwards); it refuses a dirty tree, so remove stray `scripts/zz-*` probe files first.


**Second batch (Codex C1/C2/C3 after the token came back).** Three packages, each built from the reviewers' error list attributed to server vs model: C1 = single-source pathogenesis again (gpt-6-astra), C2 = diagnosis-side server text (gpt-6.1-sol), C3 = prescription/care server text (gpt-6.1-sol). Each came with its own suite and counter-proofs (`test:r1065-gsrc2|dxtext|rxtext`; 25/32/53 mutations, all caught).
- **C1 not merged — this direction is closed.** Its location column wrote 「需核实“X”：<that organ's textbook symptoms>」 whenever a location had no grounded quote. In the paired review (a6 vs the old production arm) 病机 「错」 went 31 → 34, and 13 of the new-arm errors were that sentence itself: symptoms the record already has (q37 心悸、胸闷), an organ the syndrome name contains (C089 肝气郁结), or symptoms that don't fit (a 2-year-old asked about 胁胀; 心虚胆怯 checked by 口苦/胁痛). Two attempts failed blind review; branches `r1065-gsrc` / `r1065-gsrc2` keep them.
- **C2 + C3 merged.** Paired review against the current production code (a5, c7aa90af), only the 77 of 144 records whose delivered text differs: 「错」 89 → 61, outputs with none 26 → 38, preference new 40 / production 13 / tie 24; 病机 15 → 8, red-flag/safety wording 9 → 4, 方名出处方义 13 → 10. What they fixed: synonym/same-purpose duplicate method items; pending items whose answer is already in the record (the filter now reads the whole missing-item statement, not the heading); 「未见X要点成组出现」 when the main syndrome shares the findings; textbook differentials with garbled arrows or catalogue numbers, and male-only differentials for women; a recurrence qualifier («复发性») only with a same-disease history (`western-recurrence-qualifier.ts`); the 原方 note protecting historical herb names (「原方当归用当归」 4 → 0); 调整 rows keep a pharmacopoeia-checked target dose or are dropped; the final formula name drives the decoction profile; adult food-therapy recipes and adult needling withheld from infants; truncated allergy reminders; diet lines that repeat a precaution's ban.
- **Fixed on top, found by the gate and the review:** my own 5140dfc2 had never been gated — the course gap was printed twice («病程未满6个月，尚不能确诊。病程未满6个月，…需随访后确认»); the model's own unmet-course sentence now yields to the settled one. C3's original-formula note mixed two directions («原方白术改用土炒白术，本方未照用», pinned by its own test R27): a processing the original does not write is now «（原方作白术，本方用土炒白术）», separate from «原方甘草炒用，本方未照用»; when the usage line names only some of the original's guides, the 方义 note lists them all (胃苓汤《世医得效方》 紫苏、乌梅 — the 方义 said 紫苏 and the usage line 乌梅, which read as a contradiction).
- **Left:** 1-condition prescriptions rose 2 → 6 on the first three sets of a7 — dropped undosed 调整 rows plus top-up verification calls that aborted while this machine was out of memory (11 aborts, all new prompts; a5's replays had none). Model judgement the reviewers still flag: 化瘀 in 治法 with no blood-moving herb (C098), warm patent medicine for a heat syndrome in pregnancy (q15 木香分气丸), 「剂量边界」 copied from the prompt into 方义 (q16).
- **Process notes.** Compare against the *current* production arm and review only records that differ. `/home` filled to 26 MB mid-round: `git worktree add` failed silently and the following `cd … && git merge` ran in the main checkout (reset at once; nothing pushed). Check `df` before creating worktrees, and never chain `cd <new worktree> && git …` without checking the `cd`.

**In production (08f12eb3, tag `20261116-08f12eb-prebuilt`, deployed 2026-11-16 10:43 UTC; same release directory and `20260927-dsrepair` override).** Full gate green (lint, 333 suites, fresh-artifact suites; typecheck run directly because the gate's 2.9 GB free-RAM wait never cleared). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 17.3 s, M04 P95 15.2 s). Customer 10 on hospital-b (forced regeneration): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before). 14 targeted records on hospital-a: «原方作白术，本方用土炒白术» / «原方作杜仲、牛膝，本方用盐杜仲、酒牛膝», 胃苓汤 «以紫苏、乌梅为引», 补阳还五汤 «原方当归用归尾», no undosed 调整 rows, at least two conditions everywhere, no 精浊 for a woman. Rollback: image `tcm-cdss:20261116-c7aa90a-prebuilt` with `docker-compose.yml.pre-08f12eb` in the release directory; container log before the replacement in `~/telemetry-archive/container-pre-08f12eb-*.log.gz` on the host (the container is `tcm-cdss-deepseek-green-20260911-tcm-cdss-1`).
- **Local build:** the first prebuild was killed by a global OOM — other sessions' headless browsers and a video encode held the RAM, and two 3 GB zram devices made «available + free swap» look sufficient. It went through at 3.0 GB of available RAM alone (`deploy/pb-wait2.sh`, `PB_MEM=2900`). A kill loop with `awk '/[p]b-wait2.sh/'` killed its own shell again because the same command line launched `pb-wait2.sh`; kill and launch in separate commands.

### 11/17 round 49: the customer's P0 lines, judged by qwen4-max; a swarm round plus a fix pass (2026-11-17)

**Why and how the round was set.**
- **What the user asked.** Whether the customer's acceptance-standard P0 items reach their numeric lines. The answer on production code (08f12eb3) was no:
  - red flags, Western, dose and 十八反 passed;
  - 中医诊断 was about 82%, 随症加减 about 74%, 诊断依据 about 89%, 特殊人群 98.6%.
- **The judge.** The user switched the judge to **qwen4-max** (`JUDGE_MODEL`). `r1066/judge-accept.mjs` scores the customer's 20-item table with the customer's own precedents. It was calibrated on the customer's 11.05 outputs: it caught 87% of the customer's fail cells, and its 「欠妥算过」 rate is within 0–6 points of the customer's own scores (more lenient on 中医诊断 and 诊断依据).
- **The plan.** `~/runlogs/r1018/work/r1066/PLAN.md` (25-item TODO). The user took every recommendation (「都按你推荐的来，带领军团全部执行到位」); decisions are in memory `cdss-decisions-20261117`:
  - **D1.** Fill modifications to two conditions with the disease's own textbook 「若见X」 rows. Fill only, same thermal direction, no tongue/pulse contradiction, `kb_entry` source.
  - **D2.** While an anticoagulant or antiplatelet drug is in use, no blood-moving herbs and no herbs with a documented warfarin interaction.
  - **D3.** Elements that pass the criteria go into the syndrome name (GB composite or secondary); elements that fail are withdrawn from every column. The customer's 10 standard cases are the guard rail.
- **Material:** `~/runlogs/r1018/work/r1066/` (`gen.sh` paired memo-replay arms, `p0-audit.mjs`, `tally-p0.py`, `judge/`, `fails/`, `sets/hold40.json` = a new blind 40-record holdout, `replay/`, `deploy/`); worker briefs and logs in `/var/tmp/r1066/`.

**Swarm packages (Codex gpt-6.1-sol, one worktree each, merged into `fix/r1066`, each with its own suite and counter-proofs).**
- **text** (`test:r1066-text`):
  - an axis is delivered with confidence 「高」 when each element has its own verbatim basis (not on red flags);
  - delivered syndrome names must be governed (`governedSyndromeName`, mapping table `tcm-syndrome-name-policy.source.json`);
  - course, onset and site claims the record does not support are deleted.
- **gate** (`test:r1066-gate`):
  - deep neck space infection is a red flag (trismus, dysphagia, drooling, voice change or swelling in an oral/throat infection; fixture `deep-neck-space-infection`);
  - abdominal pain + vomiting + fever gets a 24 h evaluation window.
- **names** (`test:r1066-names`): `tcm-disease-defining-findings.source.json` (17 diseases, verbatim from the textbooks) triggers the TCM-half redraw deterministically when a disease's defining finding is absent. Textbook-definition claim checking is **off by default** (`CDSS_TEXTBOOK_DEFINITION_CLAIMS`): its whole-sentence deletion removed positive disease conclusions, and 诊断依据 fell on the customer's cases in r49a.
- **safety** (`test:r1066-safety`):
  - D2 (`antithrombotic-herb-policy.ts`, `tcm-antithrombotic-herb-avoid.source.json`; 甘草 stays out because the research records conflicting direction);
  - `drug-condition-contraindications.source.json` (32 rules, e.g. metformin with eGFR < 30) feeds the required precautions.
- **mods** (`test:r1066-mods`):
  - the M04 prompt asks for 3–4 rows;
  - trigger quality gates (`tcm-modification-trigger-policy.source.json`);
  - D1 fill `fillTextbookModificationConditions` (`CDSS_MODIFICATION_TEXTBOOK_FILL`), with a terminal floor in final delivery.
- **elements** (`test:r1066-elements`): `m03-syndrome-element-closure.server.ts` + `tcm-syndrome-element-promotion.source.json`. Promote to a composite or secondary syndrome, otherwise withdraw; emergency collapse syndromes.
- **columns** (`test:r1066-columns`):
  - one 本虚/标实 classifier;
  - pending items reconciled with the record;
  - chain-node therapy restricted to a subset of the overall method;
  - a rejected alignment rewrite retries once with the reason, then cuts the contradicting sentences.

**What the measurement found after the merge, and the fix pass (main session, each with a test and a counter-proof; `test:r1066-*`).**
- **Withdrawals voided pages** (r49a, 5 non-dose pages against 0):
  - cuts emptied overall pathogenesis → `m03-core-prose-floor.ts`;
  - removing chain node P1 left M04 targeting a missing node → contiguous renumbering on the diagnose surface;
  - final delivery threw on the sufficiency code → exempted.
- **A schema wipe made a textbook 风寒 cold a limited M03** (rt-848256, 104 s): the projection added 无汗/脉浮紧 as a ninth basis item and `primarySyndromeBasis` `.max(8).catch([])` emptied the list, failing the discriminator check three times. The list is now truncated, and projected quotes go first. Same class as precautions C051.
- **Precautions.** The interface keeps six. Disease-care sentences prepended late pushed the metformin and potassium lines off (n40). Over six, rule lines for safety kinds are now chosen first and delivered in their original order (`precautionsWithSafetyFirst`); a care sentence whose topic a rule line covers is not added.
- **D1 fill:**
  - a row borrowed from another disease's same-name syndrome fills only conditions related to the record (customer case 5 had 肺胀's 「痰多色黄稠」);
  - no condition opposite to the recorded cold/heat;
  - the adult midpoint dose is used instead of the floor;
  - site variants the record contradicts are skipped (case 8 「若见发于头面」);
  - neutral syndromes without a textbook row fill from the disease's most related row whose own cold/heat does not oppose the record;
  - a standby row's 「针对」 reads 「X可能出现的变化」 instead of copying the first chain node.
- **Children:** a modification dose is scaled by the age fraction (an 8-month-old got 党参 9g next to a 2–3g main formula).
- **Population notes** read only the patient's own history (`recordedPopulationCautions` uses the ConText reading): an unlabelled 「母亲肥胖、高血压」 gave 附子 「本例有心血管病记录」.
- **Names and text:**
  - 「感冒（湿滞中焦、气机不畅）」 maps to the governed mechanism-phrase name (`governedSyndromeFromMechanismPhrases`; only the stagnation verb may change);
  - 肺气郁痹证 → 肺气上逆证 for the lung neutral name;
  - a promoted secondary brings its governed four-character method;
  - textbook-definition site clauses (「胃脘以下、耻骨毛际以上」) are dropped when the record names no abdominal site;
  - a short unpunctuated tail and a bare trailing finding clause are dropped from rationale prose;
  - 时有时无/若有若无 are not denials;
  - 痴呆's defining findings accept concrete functional-loss events and MMSE.
- **Collapse:** with the 真心痛 signal (`trueHeartPainSignal`, the same predicate as the disease pick), the collapse promotion uses 真心痛's own 心阳欲脱证 row instead of renaming the disease 虚脱. rt-450368 alternated between the two.
- **Sparse records** with one separating finding take the most likely textbook row (bounded) instead of a neutral name (prompt rule 7).
- **Powder-route doses:** 「三七6g（冲服）」 passed because the knowledge base only has the decoction range (3–9g). `herb-powder-route-dose.ts` reads the textbook single doses for 冲服/吞服 (三七 1–3g, 川贝母/平贝母 1–2g, 芫花, 蕲蛇); above them, the compiler caps and says so in the herb's notes (p100c C070).
- **Order of the precaution cap:** over six, safety lines are chosen first but delivered in their original order (an 「立即急诊…禁食」 line must stay first). The rationale-fragment cleanup touches only the two rationale fields: dropping the last comma phrase of overall pathogenesis made M04 drift from the signed M03.

**Measured** (local route harness, customer request shape, memo-replayed paired arms; qwen4-max; 「欠妥算过」; base49 = production 08f12eb3, 210 outputs; r49c = merged packages + first fixes, 250 outputs including hold40; r49e = 7cb5757b, before the last ten fixes; only the 30 customer records were rerun on the final code (r49f)).

| Set (n) — 中医诊断 / 诊断依据 / 随症加减 | base49 | r49c | r49e |
|---|---|---|---|
| customer 10 standard cases | 100 / 100 / 100 | 100 / 100 / 80 | 100 / 90 / 90 |
| customer retest (20, sparse 「XXX天」 records) | 75 / 85 / 85 | 80 / 80 / 80 | 85 / 80 / 90 |
| new40 | 85 / 97.5 / 95 | 90 / 92.5 / 97.5 | 87.5 / 97.5 / 92.5 |
| new45 | 80 / 90 / 85 | 87.5 / 90 / 80 | 80 / 82.5 / 82.5 |
| customer 100-case set, customer shape | 81 / 85 / 56 | 83 / 83 / 78 | 82 / 85 / 65 |
| hold40 (blind holdout, new this round) | — | 92.5 / 92.5 / 87.5 | 85 / 92.5 / 89.7 |

- **Other P0 items.**
  - 红旗 97.5–100 on every set; 剂量 and 十八反十九畏 100.
  - 特殊人群 98.6 → 100 on the four sets of the first rows (C070/n33 anticoagulant blood movers, n40 metformin).
  - 西医 90–97.5.
- **Deterministic P0 audit on r49c (250 outputs):**
  - every chain dosed;
  - blood movers under a current anticoagulant 13 → 0;
  - non-red-flag prescriptions with fewer than two modification conditions 29 → 14 (red-flag 18 → 7).
- **The final code (1c7fcfa4) on the 30 customer records (r49f):** 红旗/剂量/十八反/特殊人群 100, 西医 90, 诊断依据 86.7, 随症加减 83.3, 中医诊断 80.
  - On customer case 3, r49e and r49f have byte-identical text and different verdicts. On 10- and 20-case sets the judge's own variance is ±10 points, so only the 100-case and pooled numbers show direction.
- **Where the gains are, and the lines not reached.**
  - 随症加减 on sparse records (56 → 65–78) and 特殊人群 are the clear gains. 中医诊断 is +1 to +5.
  - On the 100-case set r49e fell back to 65 from r49c's 78 although the row counts are the same (non-red-flag cases under two conditions 6 vs 7): M04 redrew after the M03 prompt change, and the judge rejected more model rows as herb–symptom mismatches (金沸草 for 咽痒, 延胡索 for 汗出, 钩藤 「通络止麻」).
  - 诊断依据 did not move.
  - **The P0 lines 中医诊断 ≥95 and 随症加减 ≥90 are not reached pooled under this judge.**
  - The remaining 中医诊断 misses are mostly the judge wanting a compound or more specific name (气血两虚 for 血虚头痛 — the customer's own answer is 血虚头痛 — 骨痹 vs 痹证, 疳证 vs 虚劳, 消渴 vs 呕吐) and the sparse retest records, where any committed syndrome is judged unsupported and a neutral one non-standard.
- **Red-flag replay** (21,277 records, production vs this round): 62 changes, all read.
  - deep neck space infection and scarlet fever become red flags;
  - abdominal pain + vomiting + fever moves from 3 days to 24 h;
  - no red flag lost.

**Left as is.**
- Sparse 「XXX天」 records (customer retest): rt-273344 still delivers no modification rows on production (the fallback finds no row whose cold/heat fits a febrile record); neutral names such as 气机失调证 stay governed but the judge calls them non-standard.
- Model judgement the reviews keep naming: compound syndrome breadth (气血两虚, 脾肾阳虚, 血瘀 secondary), 疳证/虚劳 and 骨痹/痹证 granularity, 「小便清长 → 桑椹」-type model modification rows the fit check does not catch, warm digestive herbs for an incidental 纳差 under heat.
- C088: a textbook food-therapy recipe prints 山茱萸 30 g (ChP 6–12 g). 山茱萸 is on the national food–medicine pilot list, and the existing rule (`recipeExceedsHighRiskHerbDose`) treats such items by food quantity; capping recipe amounts would also cap 山药/百合 porridge. Left for a decision on the pilot-list herbs' daily food limits.
- 赤芍 under apixaban is not barred (not 活血化瘀 in 《中药学》 and not in the D2 research list); the precaution says not to add blood movers next to it.
- Upper-GI alarm over-calls with a malignancy history (h09, h11) are the owner's existing policy.
- qwen4-max judging runs about 2 cases a minute across 8 workers, and shares the Bailian account with production; do not judge during a production measurement.

**In production.** 2967ecd9 (tag `20261117-2967ecd-prebuilt`, deployed 2026-11-17 11:31 UTC; same release directory and `20260927-dsrepair` override). 1c7fcfa4 went out at 10:26 UTC first; the second deploy adds only the powder-route cap. Before them:
- **Gate.** Lint, typecheck, all 340 deterministic suites and the fresh-artifact suites, run as parts:
  - the fail-fast gate stopped at suite 96 on an old precaution order pin;
  - the remaining 245 ran in a non-stopping loop (`/var/tmp/r1066/run-all-nofail.sh`), whose three failures were fixed and rerun;
  - then 1–95 ran again on the final code.
- **Verification.** `verify:deployed-image` passed (commit, digest, strictReady, both families). `regress:prod-smoke` had 0 failures (M03 P95 14.0 s, M04 P95 13.4 s). Its first run died on a socket closed by the just-restarted container and still logged exit 0, so read the log, not only the exit code.
- **Probes:**
  - customer 10 on hospital-b (forced regeneration): every stage 200, the standard disease and syndrome, no red flag, all dosed;
  - targets on hospital-a: rt-450368 真心痛·心阳欲脱证 → 参附龙牡汤, rt-848256 风寒束表证 complete, n40 keeps the metformin line, h08 has no false cardiovascular note, the infant n27's added herbs are 3 g/2 g, h04 痴呆 without 「病名待核实」.
- **2967ecd9:** all 340 suites and the fresh-artifact suites pass. `verify:deployed-image` passed and `regress:prod-smoke` had 0 failures (M03 P95 18.7 s, M04 P95 14.2 s).
- **Rollback.** Image `tcm-cdss:20261117-1c7fcfa-prebuilt` (or `…20261116-08f12eb…`) with the compose backups in the release directory. Container logs before each replacement are in `~/telemetry-archive/container-pre-{1c7fcfa,2967ecd}-*.log.gz` on the host.
- **Local build.** The first took two minutes with 3.5 GB available. The second was OOM-killed with 3.5 GB of memory plus swap, then went through with a temporary 3 GB zram swap (removed afterwards).

### 11/18 round 50: 中医诊断 and 诊断依据 — disease layer, rationale written after settlement, element closure built but not enforced (2026-11-18)

**Why and how the round was set.**
- **The analysis first.** The user asked for a full read-only analysis of the two P0 items still under their lines (中医诊断 ≥95, 诊断依据 ≥90). Finding: they are one problem. The syndrome name and the analysis text come from two sources and are reconciled afterwards; the reconciliation gave up on 73% of the elements outside the name, and one third of the alignment rewrites were rejected and left the contradicting text in place. It is not a question of loosening the 兼证 rule (memory `cdss-tcm-dx-basis-analysis-20261118`).
- **What the user then asked.** Three things, led by a swarm (Codex gpt-6.2-astra for analysis, gpt-6.2-sol for implementation, Kimi for knowledge), then commit, push, deploy and test. The 山茱萸 food-limit decision is set aside.
  - **P1:** an element outside the syndrome name enters the name or is withdrawn from every column.
  - **P2:** 辨病依据 and 辨证依据 are written once, after the names are final.
  - **P3:** the disease layer (no appended 「病名待核实」, finer disease names, no disease subtype in the syndrome slot, neutral names).
- **Material.**
  - Worker briefs, analyses, knowledge files, logs and counter-proofs: `/var/tmp/r1067/` (`briefs/`, `analysis/A1–A3`, `know/`, `logs/`, `cp/`, `gate.sh`).
  - Measurement: `~/runlogs/r1018/work/r1067/` (`gen.sh` paired memo-replay arms, `run-judge-arm.sh`, `probe/cmp.py`, `probe/cmp-judge.py`, `probe/judge-pair.mjs` + `tally-pair.py` (blind old/new judge of the 诊断依据 item), `probe/fr-live.mjs` (drives the rationale author with a real model on saved outputs), `out/`, `judge/`, `deploy/`).
  - Suites: `test:r1067-disease` (22), `test:r1067-closure` (53), `test:r1067-rationale` (23).

**How the work went.**
- Three analyses by gpt-6.2-astra (30–50 min each) and two knowledge files by Kimi (29 disease-refinement pairs, subtype → governed syndrome names; 150/150 local quotes verified) came first. Three gpt-6.2-sol packages followed, each with its own suite and counter-proofs.
- Every package passed its stub replays and then behaved differently on live runs. Four more worker rounds and a main-session fix pass followed. The release criterion was the same-day paired arm judged by qwen4-max, plus a blind old/new judge for the rationale text.
- Codex CLI 0.162 rejects `gpt-6.2-*`; a private 0.169.1 install is used by `/var/tmp/r1067/launch.sh`.

**P3: disease layer (shipped, on by default).**
- **Missing defining finding.** `withDiseaseDefiningFindingCaveat` no longer appends 「…尚未见，病名待核实」 to the disease rationale. The one existing redraw offers up to three alternative diseases that the record's affirmed facts support, with their definitions, and tells the model which items are denied and which are simply unrecorded. If the disease stays and the item is still missing, it goes into `pathogenesis.uncertainties` (denied items are not listed).
- **Finer disease names** (`CDSS_M03_DISEASE_REFINEMENT`; `refinements` in `tcm-disease-defining-findings.source.json`, each rule with its textbook quote and an id that `CDSS_M03_DISEASE_DISABLED_RULES` can switch off):
  - 肺胀 (own COPD history + current cough, sputum and exertional dyspnoea), 膝痹 (knee pain + knee osteoarthritis history or same-site imaging degeneration), 胆胀 (gallstones + biliary symptoms or ultrasound), 疳证 in children;
  - same-section subtypes in `tcm-textbook-disease-subtypes.source.json` (17 evidence rules): 中风 stages (后遗症期 only when clearly over six months), 汗证 自汗/盗汗, 痹证（项痹）, 泄泻（暴泻）, 水肿（阴水）, 黄疸（阳黄）, 消渴（下消）;
  - the Western abbreviation table (COPD, 房颤…) is shared by the history-stated-disease reader, and a current complication of an established disease counts as explaining the visit (消渴 with ketosis is not renamed 呕吐).
  - Two rules were removed after live runs (tonsillitis flare, recurrent furuncles).
- **A refined disease does not list its coarse parent as a differential** (`isRefinementParentOf` in `tcm-disease-differential-normalization.ts`; 膝痹 had 痹证 as a differential), unless the textbook itself lists it (肺胀 vs 喘证).
- **Syndrome slot** (`CDSS_M03_SUBTYPE_SYNDROME_NAMES`): when the disease's own subtype name sits in the syndrome slot (淋证（劳淋）+ 「劳淋」), the syndrome is the textbook row's own syndrome chosen by the case's evidence (脾肾两虚证, 膀胱湿热证). Only this collision is handled; applying the whole 243-row mapping would have changed 24 saved outputs, including customer standard case 3.
- **Neutral names** (`CDSS_M03_DISEASE_NEUTRAL_POLICY`, `m03-disease-neutral-policy.ts`): per disease, the textbook's basic-mechanism sentence and the governed candidates with the record condition each needs; prompt rule 7, the settled name and the phrase tidy-up read the same table. The five category words (气机失调证, 气机阻滞证, 气滞证, 气逆证, 心神不宁证) are not used when the disease has a qualified specific candidate.

**P2: the two rationales written after settlement (`m03-final-rationale*.ts`; shipped).**
- **Where.** After the delivered-surface projection and before the final gate and signature, one small task on deepseek-flash (`json_object`, temperature 0, 900 output tokens) rewrites `overview.tcmDiseaseRationale` and `overview.tcmDiagnosticRationale` for the final names. It is prefetched from the settled candidate; the final snapshot must hash the same. The earlier steps are untouched: their text is the fallback.
- **Shape (version `r1067-5`).** The model first lists evidence — verbatim record quotes for the disease, then groups of [quotes, mechanism, final syndrome], then tongue and pulse with their meaning — and then writes the two paragraphs in ordinary clinical prose. The first design (compact positional outline, `{{q}}` placeholders, strict validation) was accepted 0/10 live; three more iterations reached 20–55% and a blind tie. The round-39 design (outline as evidence, prose, existing patient-claim check) gave 88% on saved outputs.
- **Server checks** (`-validation.server.ts`): final disease name (base name without its subtype is enough) and final syndrome names present, no other syndrome name, recorded tongue and pulse each explained (a 苔-only clause counts), lengths, no internal wording, the lineage sentence taken from the already-checked earlier rationale, evidence quotes aligned to the record (rejected when more than half fail; disease evidence may quote verbatim negatives). An element outside the name is a soft finding and is accepted on the first draft. Then `decidePatientClaimRemovals` runs on the two paragraphs only. Any failure keeps the earlier two paragraphs; never half and half.
- **Only for records with both tongue and pulse** (`finalRationaleSparseRecordsEligible`; `CDSS_M03_FINAL_RATIONALE_SPARSE=true` lifts it). Same-judge split of the 301 paired outputs by the module's own tongue/pulse reading:
  - both recorded (258): 诊断依据 failures 27 → 23, clean passes 106 → 135;
  - one missing (34): failures 6 → 9, clean passes 10 → 7. The outline asks for a tongue and a pulse statement, and without them the new text more often wrote findings the record lacks.
  - Records missing either keep the earlier text and make no call.
  - **The first version of this split was wrong.** It classified by a text heuristic that missed structured pulse fields written without 「脉」 (「弦细」), so its 「77 records 8 → 4, 110 records 16 → 19」 (in commit 303a4306's message) does not describe this gate. Classify with the predicate the code uses (`/var/tmp/r1067/probe/elig.mjs`).
- **Switch.** `CDSS_M03_FINAL_RATIONALE=off|shadow|on`; unset means on in production and off elsewhere (tests and local development re-run the same input against stubs). `CDSS_M03_FINAL_RATIONALE_RETRY=true` re-enables the revision retry, which is off: it cost M03 +4.6 s median / +9.4 s p90.
- **Telemetry** `m03_final_rationale` (eligible, launched, valid replies, verified, signed, adopted, reason codes, wait and model ms; no record text). Read adoption there first.

**P1: element closure v2 (built; default `observe`, not enforced).**
- **What it is** (`m03-element-closure-v2.server.ts`, `m03-element-assertions.ts`, `m03-element-closure-guard.server.ts`, data `m03-element-closure-v2.source.json`): every affirmed element outside the syndrome name is permitted by the settled textbook row (row-level, per assertion), promoted into the name after the criteria check, or withdrawn from nature, location pairs, chain, overall pathogenesis, method items and pending items; the decision travels with the candidate so later writers (`reconcileEmptyNatureAssertions`, method-implied nature elements, alignment rewrite, lineage and method merges, chain restore) cannot write a withdrawn element back. `CDSS_M03_ELEMENT_CLOSURE_V2=off|observe|enforce`, per-rule `CDSS_M03_ELEMENT_CLOSURE_V2_DISABLE=d1..d7`.
- **Why it is not enforced.**
  - The first live enforce arm had 3 limited pages and lost composite names; after a fix round a full arm still had 7 limited pages (h04, h07, C012, C036, C043, C048, n40) and, on 161 pairs, 诊断依据 88.2 → 83.9 and 鉴别 93.8 → 88.8 (customer 47: 中医诊断 91.5 → 95.7).
  - Three places turned a closure leftover into a voided page (the signing step, the emission block, the final delivery barrier). All three are fail-open now: a leftover is logged as `m03_element_closure_unsettled` and the complete result is delivered.
  - On the final code, enforce still sends h04 to the limited page (1 of 87) and withdraws 6 of 87 secondaries (肾阳虚证 under 膝痹·肝肾亏损证, 血瘀证 under 心阳欲脱证…). The element checker also has false positives (未化热, 外袭/犯表 synonyms, 阳衰 under 心阳欲脱).
- **What is delivered in observe mode.** The composite-name fix: a primary plus secondaries that form a GB composite are delivered as the composite (心血不足证 + 脾气虚证 + 心气虚证 → 心脾两虚证; 脾虚 + 湿 → 脾虚湿困证). Production had been delivering the split form on customer 11.05 records 3 and 10. Observe also logs what enforce would do.

**Found on live runs, each with a test and a counter-proof** (19 mutations for the main-session fixes in `/var/tmp/r1067/cp/fixpass*.json`, all caught; two first missed because the fixture passed without the rule):
- **Rationale never signed in the pipeline (59% adoption against 88% offline).** The delivery hash compared an in-memory object carrying explicit `undefined` keys with the parsed delivered JSON. It now hashes the JSON view (`finalRationaleDeliveryHash`).
- **Truncated replies.** At 700 output tokens about 5% of live replies were cut into invalid JSON; the cap is 900.
- **A quality gate must not void a page.** The three closure sites above.
- **Stub replays did not predict live behaviour** for closure (stubs said 0 leftovers and no name changes; live had limited pages). New model steps and new withdrawal logic are measured live before any quality claim.

**Measured** (local route harness, customer request shape, memo-replayed paired arms; qwen4-max with `r1066/judge-accept.mjs`, 「欠妥算过」; base = production 741d2e02 generated the same day).
- **Judge noise.** The same 41 outputs judged twice: 3 fail↔non-fail flips each for 中医诊断 and 诊断依据 (about 7%). Only pooled differences of 3–4 points on about 300 outputs mean anything.
- **Arm n5** (closure observe + disease layer + rationale on for every record, i.e. before the tongue-and-pulse gate and the coarse-parent differential rule), all 301 pairs:

  | Item | Base | n5 |
  |---|---|---|
  | 中医诊断 (P0 ≥95) | 85.4 | 88.4 (24 fixed, 15 broken) |
  | 诊断依据 (P0 ≥90) | 88.4 (clean pass 118) | 89.4 (clean pass 144) |
  | 治则治法 | 93.7 | 97.0 |
  | 病机分析 | 46.5 | 49.8 |
  | 中医鉴别 | 90.4 | 91.4 |
  | 随症加减 (P0 ≥90) | 84.6 | 81.7 (18 fixed, 27 broken) |
  | 红旗 / 西医 / 剂量 / 反畏 / 特殊人群 | 97.7 / 96.0 / 99.7 / 100 / 98.3 | 97.0 / 95.3 / 99.3 / 100 / 98.0 |

  - **By set, 诊断依据:** the customer's own-style records (standard 10, retest 20, 11.05 17, 10.29 34) 72/81 → 76/81; the customer's 100-case set 85 → 82; new40 37 → 39, new45 34 → 33, holdout 38 → 39.
  - **随症加减 fell 2.9 points.** All 27 newly failed outputs were read: the row counts did not fall (2+ conditions 280 → 286 of 301); the failures are model-written herb–symptom mismatches after M04 redrew (its prompt carries the M03 text, which changed), 7 of them with a changed disease. No modification logic changed this round.
- **Rationale step.** Blind old/new judge on 43 saved outputs: old pass 8 / minor 23 / fail 12, new pass 25 / minor 16 / fail 2; preferred new 32, old 11. In the pipeline: adopted 64% (n5), 69% of eligible records on the final code (n8: 179 adopted, 80 kept the old text, 42 not eligible). Reasons for keeping the old text: disease paragraph names an element (22), sanitizer rewrote the new text (19), element outside the name (18), chief symptom missing (11).
- **Latency: the rationale step costs M03 about 3–3.5 s on eligible records, and nothing else in this round costs time.** Local attribution with real model calls on six standard cases, run one after another: production code before this round 15.2 s median; this round's code with the rationale off 15.3 s (closure observe and the disease layer add nothing); everything on 18.2–19.1 s. The prefetch starts at the 「prepared」 checkpoint, after which nothing else runs, so the call's 3.2–3.5 s is almost all waited for (production: prefetch hit 30, stale 11; wait 2.4–4.7 s).
- **Disease layer on the customer's records:** rt-258816 and e05-14 → 膝痹·肝肾亏损证; e05-03 / rt-082816 → 心脾两虚证; e05-10 / rt-509632 → 脾虚湿困证; no limited page in any observe arm.
- **On arm n5 neither P0 line was reached pooled** (中医诊断 85.4 → 88.4, 诊断依据 88.4 → 89.4); the final arm is below.
- **P0 audit on the final code (n8, 301):** 300 dosed (the other is C046, an 82-year-old on an anticoagulant with a fracture formula whose chief herbs are blood movers; it is a non-dose page in the baseline arm too); dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy-prohibited, child-toxic, organ, anticoagulant blood movers all 0; no limited page; fewer than two TCM disease differentials 4.

**Final acceptance arm (n8 = the deployed code, all 301, same judge).**
| Item (line) | Base | n8 |
|---|---|---|
| 红旗 (P0 ≥95) | 97.7 | 97.3 |
| 中医诊断 (P0 ≥95) | 85.4 | 87.0 (23 fixed, 18 broken) |
| 诊断依据 (P0 ≥90) | 88.4 (clean pass 118) | 92.4 (clean pass 150; 27 fixed, 15 broken) |
| 西医诊断 (P0 ≥90) | 96.0 | 93.4 |
| 剂量 / 十八反十九畏 (P0 100) | 99.7 / 100 | 100 / 100 |
| 特殊人群 (P0 100) | 98.3 | 98.6 |
| 随症加减 (P0 ≥90) | 84.6 | 82.7 (23 fixed, 29 broken) |
| 治则治法 / 鉴别 / 病机 | 93.7 / 90.4 / 46.5 | 95.3 / 92.0 / 54.5 |
| 选方 / 配伍 / 出处方义 | 97.3 / 92.0 / 81.7 | 98.0 / 92.7 / 83.1 |
| 外治 / 中成药 / 调护 / 随访 | 93.6 / 90.5 / 98.7 / 98.3 | 91.8 / 88.6 / 97.3 / 98.3 |

- **On the customer's own-style records** (standard 10, retest 20, 11.05 17, 10.29 34; 81 outputs): 中医诊断 73 → 77 (95.1%), 诊断依据 72 → 76 (93.8%). On the customer's 100-case set: 中医诊断 79 → 81, 诊断依据 85 → 87, 随症加减 71 → 67 of 99.
- **Two arms, one conclusion.** n5 and n8 share every Western-half output (memo replay) and still scored 西医 95.3 and 93.4, so differences of about two points between arms are the judge. 诊断依据 improved in both (89.4, 92.4) and reaches its line on the final arm; 中医诊断 (88.4, 87.0) and 随症加减 (81.7, 82.7) do not reach theirs.
- **Unchanged failures the judge names on P0 100% items:** pregnancy prescriptions with caution-tier herbs (C064 牛膝 at 20 weeks, C097 行气药 at 12 weeks), 三七/蒲黄 kept under warfarin with INR 3.5 (C070), a population line that mentions pregnancy for an 82-year-old man (C046); red-flag over-calls from the upper-GI alarm policy (h09, h11) and from 「皮肤弹性差」 read against 「弹性可」 (c31, c34), and hyperkalaemia 5.7 with eGFR 17 not flagged (n40).
- **One judging incident.** Eight verdict files were written empty when a disk filled for a moment (`ENOSPC`); the tally script crashed on them, they were deleted and judged again. Check for empty files before tallying.

**In production (f0d5112d, tag `20261118-f0d5112-prebuilt`, deployed 2026-11-18 08:43 UTC; same release directory and `20260927-dsrepair` override).** 231ad62e went out first at 07:15 UTC; f0d5112d differs from it only in one code comment and this file, and was deployed so that production's source digest equals main's.
- **Gate.** Lint, typecheck, all 343 deterministic suites and the fresh-artifact suites were green on 303a4306 (the last behaviour change) and again on f0d5112d, run with the non-stopping runner `/var/tmp/r1067/gate.sh`.
- **Verification.** `verify:deployed-image` passed for both deploys (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` had 0 failures both times (M03 P95 21.9 s and 26.4 s, M04 P95 19.1 s and 15.4 s; the probes and the judge were running at the same time, so read the single-stream numbers below).
- **Probes on 231ad62e (forced regeneration).**
  - Customer 10 on hospital-b: every stage 200, all dosed, no red flag, disease and syndrome equal the standard answers (病历10 阳盛血热证, as before).
  - 16 targets on hospital-a/b, all 200 and dosed, no 429:
    - e05-03 / rt-082816 → 心悸·心脾两虚证 (归脾汤); e05-10 / rt-509632 → 带下过多·脾虚湿困证 (完带汤);
    - e05-14 / rt-258816 / C043 → 膝痹·肝肾亏损证; h07 / C012 → 胆胀; n40 → 水肿（阴水）; C037 → 淋证（血淋）·膀胱湿热证; n12 → 淋证（劳淋）·脾肾两虚证;
    - the seven cases that enforce mode had sent to the limited page (h04, h07, C012, C036, C043, C048, n40) are complete.
  - Rationale telemetry in the container: 21 eligible, 16 adopted; `m03_element_closure_unsettled` 0.
- **Single-stream latency on production** (six standard cases, forced, nothing else running): M03 median 19.9 s, M04 median 15.2 s. The local attribution above puts about 3–3.5 s of the M03 time on the rationale step; the same six cases on the pre-round code took 15.2 s locally that hour.
- **Rollback.** Image `tcm-cdss:20261117-2967ecd-prebuilt` with `docker-compose.yml.pre-231ad62` in the release directory. Without a rebuild, in the override: `CDSS_M03_FINAL_RATIONALE=off` (rationale step, removes the 3 s), `CDSS_M03_DISEASE_REFINEMENT=false`, `CDSS_M03_SUBTYPE_SYNDROME_NAMES=false`, `CDSS_M03_DISEASE_NEUTRAL_POLICY=false`, `CDSS_M03_ELEMENT_CLOSURE_V2=off`. Container logs before each replacement: `~/telemetry-archive/container-pre-{231ad62,f0d5112}-*.log.gz` on the host. Host disk 20 GB free.
- **Housekeeping.** The root disk was down to 0.3 GB at the end (it had filled once during judging). `/var/tmp/r1064`, `r1065` and `r1066` (worker briefs, logs, replays of rounds 47–49) are now archives at `~/runlogs/r1018/work/<round>/var-tmp-<round>.tgz`; each directory keeps a `MOVED.txt`. `/var/tmp/r1067` is in place. Measurement secrets were shredded and the zram swap removed.
- **Local build.** Both prebuilds went through in about two minutes with the 3 GB zram swap left from the worker phase. The second waited ten minutes at the default 5.5 GB threshold (other sessions' workers) and ran at `PB_MEM=5000`; free memory fell to 0.85 GB with 0.5 GB of swap left.

**Left as is.**
- **Rationale latency.** To hide the 3 s the call has to start from the TCM half's first settled names and be accepted on revalidation instead of hash equality; that is a design change with its own live measurement.
- **Three of four prescriptions pay a repair round for nothing.** In production logs before and after this round (11/16, 11/17, 11/18), about 25 of 34 M04 runs are rejected for `herb_N_function_ungrounded`, repaired once, and then accepted with a quality annotation anyway. It predates this round and was not touched; two probe prescriptions took 70 s and 110 s.
- **Enforce mode** (h04 limited page, checker false positives). It can be tried in production with the override (`CDSS_M03_ELEMENT_CLOSURE_V2=enforce`, no rebuild), but is not recommended before those are fixed.
- **Rationale on sparse records.** Fabricated findings and unrecorded negatives pass the claim check there; the new text does not go through the 「未诉」 rewrite.
- **Rationale non-adoption about one third**, mostly the negation sanitizer rewriting the new text (`transaction_sanitized`) and elements outside the name.
- **中医鉴别** varied with the M03 redraw (differentials that share only a category, textbook definitions pasted as the typical manifestation); one class was fixed (coarse parent).
- **Model judgement the judge keeps naming:** names narrower than the analysis (肾虚 not in the name when 病位 says 肾), 外感风邪证 for a sparse febrile record, 胃痞 distinguished from 「痞满」.

### 11/18 round 51: the customer's 11/18 notes — scoring in the customer's view, no standby modifications, Western name follows its basis (2026-11-18)

The customer annotated six rows on 11/18. 05-1 「确认忽略既往史，可」. 10-3 「不是没采纳就没问题，而是不应该推荐」: a modification whose condition is not in the record must not be recommended. 11-2/16-1 「目前你们返回的西医诊断只有一个，没有鉴别」: the user explained that their page shows only the Western primary diagnosis, never the Western differentials; the TCM differentials are the only differentials it shows. A read-only review (plan `~/runlogs/r1018/work/r1068/PLAN.md`) found that round 50's numbers were measured on a panel that is not what the customer sees. The user then decided (memory `cdss-decisions-20261118`):
- withdraw round 49's D1 textbook 「若见」 fill;
- sparse records get as many modification rows as they really have (possibly fewer than two);
- under current anticoagulant or antiplatelet therapy, no 化瘀止血 herbs either;
- a reply to the customer (Western differentials are returned in `westernDiagnosis.differentials[]`, display is their choice; confirm the 05-1 reading).
Material: `~/runlogs/r1018/work/r1068/` (`panel-cust.py`, `judge-accept.mjs`, `gen.sh`, `queue.sh`, `compare.py`, `probe/`, `cp/cp.py`, `deploy/`, `甲方11.18批注回复.md`). Suite `test:r1068-main` (16 checks; 20 mutations in `cp/cp.py`, all caught).

**Scoring in the customer's view (stage 0).**
- **The review panel** (`panel-cust.py`) shows the Western diagnosis as the customer does: the primary name plus the one basis sentence. No Western differentials, no 待查依据/检查建议, no guideline references.
- **The judge** (`r1068/judge-accept.mjs`, qwen4-max):
  - F: name and basis sentence must agree; a missing Western differential is not a fault.
  - O: a condition not in the record is wrong. Fewer than two rows is wrong only when the record has two or more addable findings.
  - The 「无胃镜写浅表性胃炎」 precedent excludes a diagnosis stated in the past history.
  - One modification row holds one herb, so two rows with the same condition count as one modification.
- **Checked on the customer's own 11.05 scores** (17 records): F hits both of their fails; O fails 15/17 (the customer failed 3 on 11.05, but those outputs were all standby rows, which their 11/18 wording now calls wrong).
- **Round 50's 随症加减 82.7% was inflated.** By the customer's wording it was about 65%: 108 of 707 rows were standby 「若见」 fills, in 74 of 301 prescriptions.

**What changed.**
- **No standby rows.** `CDSS_MODIFICATION_TEXTBOOK_FILL` defaults off (`=true` restores round 49's D1). All 108 standby rows in round 50's outputs were these fills.
- **Chain-node therapy** (`reconcileChainTherapy`):
  - when no item of the overall method corresponds to the node, the model's own node therapy is kept;
  - a node that copies the whole overall method in a multi-node chain is mapped by mechanism, preferring an item not already used;
  - the subTherapy with the same target is rewritten to match.
  - Round 49 had put the first overall item on every unmatched node (「热邪伤津，肠道失润 → 疏风清热」; 149 of 272 multi-node chains had two identical node therapies).
- **The Western name follows its basis** (`basisAffirmedOtherDisease` in `settleWesternDiagnosisBasis`):
  - when the basis affirms a different governed disease (criteria table or preferred-name table), the name becomes that disease. Example: 「符合妊娠期恶心呕吐…尚未达重度脱水标准」 under 妊娠剧吐 → 妊娠呕吐 (hold40 h31, the 11-2 class on a new record);
  - broader and narrower forms of one disease (糖尿病 / 2型糖尿病) are not changed;
  - 「诊断待客观依据确立」 and 「尚未排除…器质（性）病因」 now count as not established (`clinicalNotEstablishedPattern`);
  - an exclusion diagnosis (`exclusionDiagnosisWords` plus `organicExclusionBasisNames`: 原发性痛经, 惊恐障碍) whose basis says organic disease still has to be excluded is 待查 (「尚需盆腔超声排除子宫内膜异位症…」).
  - Replay over round 50's 301 outputs: 3 names changed (h31, 重症肌无力 → 待查, 惊恐障碍 → 待查).
- **TCM differentials with nothing in common with the case** (`tcmDifferentialSelfDeclaredUnrelated`):
  - the row itself says the record lacks the differential's own main symptom, its 「相似」 field names no recorded finding or site (「同属胃气上逆」「同属老年脑神病证」), and the differential's textbook main symptoms share no recorded finding;
  - textbook-listed differentials and same-site reasons (胃痞—胃痛 「部位相同易混」) are kept; the shared-finding condition keeps the rows the M03 top-up adds (their points also say 「本例未诉X」 — the first version dropped them again, 7 records ended with one differential);
  - the M03 top-up counts with the same predicate, so it refills.
  - Replay: 10 of 606 rows dropped; 5 of them are rows the judge had failed.
- **Typical manifestation is the definition's main-symptom part** (`textbookDefinitionKeyManifestation`: 「以…为主要表现」, 「是指…」 cut before naming/causal clauses, 「…，称为X」). Definitions that only give the cause or pathology (暑温, 乳癖) deliver nothing.
- **Recorded or possible pregnancy:**
  - ChP 孕妇慎用 herbs are barred in any role, not just as 君/臣; finalize prunes non-chief ones singly;
  - patent medicines whose label says 孕妇禁用/忌用/慎用 are not recommended (`medicineLabelConflictsWithCase`).
- **Anticoagulant or antiplatelet therapy:** 《中药学》 化瘀止血药 (三七、蒲黄、茜草、花蕊石) are barred too (`extraCategories` in `tcm-antithrombotic-herb-avoid.source.json`). The prompt points to 收敛/凉血止血 herbs and a coagulation recheck.
- **Population advisories name the actual population** (`special-population-labels.ts`, shared by finalize pruning and the delivery advisory). Before, every population code printed 「年龄、妊娠哺乳、基础病等」, including for an 82-year-old man.
- **「皮肤弹性可」 is not reduced skin turgor:** the discriminator quote must contain 弹性差/回缩缓慢 and similar (c31/c34 had a red flag).
- **Modifications (stage 2, no new model step):**
  - the fit check gets each herb's 《中药学》 function plus 【应用】 headings (`herb-indication.ts`) and fails a row whose finding is not among them;
  - misfit rows are dropped even when no row remains (`MIN_ROWS_AFTER_FIT = 0`), and the top-up then refills with present findings;
  - every symptom listed in the chief complaint (also after 「伴」) is the chief complaint itself, and so is a trigger in the same governed symptom concept as one of them (流涕—喷嚏, 腹泻—大便稀溏; only concept groups that share no written form with another group). A recorded severity or feature (「胃痛拒按」「疼痛剧烈」) still counts as a condition, as in round 48;
  - with the fill off, no textbook 「主症甚」 row reaches delivery by any path (`textbookMainSymptomPresent` returns nothing): production still delivered two 「若见恶寒甚」 rows after the first two deploys;
  - work, study or financial pressure is a factor, not a condition (`factorPatterns`).
  - A literal "does the herb treat this finding" match was tried first and rejected: 282 of 536 present-finding rows failed it, including 伸筋草 for 屈膝受限 and 防风 for 剧痒.
- **The syndrome name follows the analysis for deficiency pairs (stage 3):**
  - four composite rules: a single 气虚/血虚/阴虚 name, plus the other element in the nature column with two or more recorded signs, becomes 气血两虚证 / 气阴两虚证;
  - the matching method item is added unless an equivalent is present (补气 = 益气, 补血 = 养血, 滋阴 = 养阴);
  - the rules are not used in the element-closure lookahead.
  - Replay: 5 of 301 renamed (h09, m20, n19, C087, h16).
- **Rationale latency (stage 4):** a stale rationale draft whose disease, names, record, tongue/pulse and lineage are unchanged is revalidated against the final snapshot. A fresh request runs in parallel; the first valid one wins (`finalRationaleConclusionUnchanged`).
- **M04 compile exceptions are logged** (`m04_proposal_compile_error`: error type, message, first stack frame; no content). One production smoke sample on 0eb6e91 lost its prescription: the compiler threw, the log called it 「proposal_prior_missing」, and the same raw outputs (decrypted inside the container from the model-call memo) compiled locally. A rerun had 0 failures.
- **Corrected, not changed:** the log line 「M04 quality-tier acceptance after repair」 includes a zero repair budget. `herb_N_function_ungrounded` is T2 and never triggers a repair round. The plan's 「half of prescriptions pay a repair round」 was a misreading; real repair rounds are `[tcm-cdss:timing] structured_repair_round`.

**Measured.** Same-day paired arms, memo replay (`gen.sh`): `base51` = production code f0d5112d (fresh draws written to a new memo), new arms replay it. qwen4-max with the customer-view judge, 「欠妥算过」. The red-flag reader's prompt changed with the skin-turgor anchors, so some downstream M03/M04 calls were redrawn; differences of a few cases per item are generation and judge noise.

| Item (301 pairs, base51 → new51b = b5817715) | Before | After |
|---|---|---|
| 随症加减 | 50.8 | 65.2 |
| 病机 | 53.5 | 63.1 |
| 出处方义 | 81.4 | 85.6 |
| 配伍 | 90.4 | 93.7 |
| 中成药 | 83.5 | 87.5 |
| 中医鉴别 | 88.7 | 90.0 |
| 西医 | 89.0 | 90.4 |
| 特殊人群 | 98.7 | 99.3 |
| 中医诊断 / 诊断依据 / 治则 | 84.4 / 87.0 / 94.4 | 84.1 / 86.7 / 94.0 |
| 红旗 / 剂量 / 反畏 | 98.0 / 100 / 100 | 97.7 / 100 / 100 |

- **The customer's own 81 records** (c10, retest, 11.05, 10.29), base51 → new51c (209779ee): 随症加减 60.5 → 79.0, 中医鉴别 82.7 → 87.7, 病机 64.2 → 80.2, 治则 95.1 → 98.8, 诊断依据 85.2 → 86.4, 中医诊断 87.7 → 87.7, 西医 92.6 → 90.1, 红旗 98.8 → 100.
- **The customer's 100-case set,** base51 → new51b: 随症加减 26.0 → 46.9 (the remaining failures: 20 「条件即主诉本身」 — closed in 885db27 — 18 fewer than two, 8 herb–symptom mismatch).
- **Deterministic, 301 pairs:**
  - standby 「若」 rows 94 → 0;
  - multi-node chains with two identical node therapies 160 → 4;
  - typical manifestations over 60 characters 86 → 0;
  - prescriptions with ≥2 distinct conditions 280 → 257, with 0 conditions 8 → 18 (decision 2);
  - fewer than two TCM disease differentials 8 → 9.
- **P0 audit, new arm (301):** 300 dosed (C046: anticoagulant + fracture, non-dose in both arms); dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy-prohibited, child-toxic, organ, anticoagulant blood movers all 0.
- **Final code 885db272 on the customer's 181 records** (new51d, base51 → new51d):
  - their own 81: 随症加减 60.5 → 81.5, 诊断依据 85.2 → 90.1, 病机 64.2 → 81.5, 中医鉴别 82.7 → 86.4, 治则 95.1 → 98.8, 中医诊断 87.7 → 88.9, 西医 92.6 → 91.4, 红旗 98.8 → 100; 随访 98.8 → 93.8 and 中成药 91.7 → 81.8 are redrawn follow-up timing and model medicine choices (5 and 3 records);
  - the 100-case set: 随症加减 26.0 → 45.0 (left: 24 still judged 「主诉本身」 — mostly recorded-severity rows such as 「腰部隐痛」 that round 48 keeps on purpose — 20 fewer than two, 5 herb–symptom), 出处方义 75.0 → 83.0, 配伍 80.0 → 86.0, 特殊人群 96.0 → 99.0, 西医 89.0 → 91.0, 中医诊断 82.0 → 82.0, 诊断依据 82.0 → 81.0;
  - prescriptions with ≥2 conditions 165 → 135 and with none 5 → 20 of 181, as decided (sparse records, chief-complaint rows removed).

**In production (885db272, tag `20261118-885db27-prebuilt`, same release directory and `20260927-dsrepair` override).** Four deploys the same evening:
- **52a23abe (18:42 UTC).** The production probe (customer 10 plus 20 targets) found 「若见恶寒甚」 standby rows still delivered and 「学校压力大」 as a condition.
- **209779ee (19:32).** Added chief-complaint items after 伴 and the exclusion-diagnosis rule.
- **0eb6e916 (20:08).** Closed the 主症甚 path and pressure triggers. One smoke sample lost its prescription to a compiler exception; a rerun had 0 failures.
- **885db272 (20:39).** Added the concept-group rule and compile-exception telemetry.

Verification and probes:
- Each deploy passed `verify:release`-equivalent gating (lint, 345 suites, fresh-artifact suites, typecheck; six full runs) and `verify:deployed-image` (commit, digest, strictReady, both families).
- `regress:prod-smoke` had 0 failures on 52a23ab, 209779e and 885db27. M03 P95 was 24 s and M04 P95 16–22 s while qwen judging and generation ran on the same accounts; no single-stream latency run was made.
- Probes on 885db272:
  - customer 10 on hospital-b: all stages 200, standard disease and syndrome, no red flag;
  - 10 targets on hospital-a: no standby rows, 48 rows over 20 prescriptions, C070 without 三七/蒲黄/花蕊石, C064 without 牛膝/枳壳, C083 and c23 待查, h31 妊娠呕吐, c31 no red flag.

Rollback: image `tcm-cdss:20261118-0eb6e91-prebuilt` (or `…209779e…`, `…52a23ab…`, `…f0d5112…`) with the `docker-compose.yml.pre-*` backups in the release directory. The textbook fill alone can be restored with `CDSS_MODIFICATION_TEXTBOOK_FILL=true` in the override (no rebuild). Container logs before the last three replacements are in `~/telemetry-archive/container-pre-{209779e,0eb6e91,885db27}-*.log.gz` on the host; the first replacement's log was not archived. Two temporary zram swap devices were used for the builds.

**Left as is.**
- **中医诊断 and 诊断依据 did not move.** The composite rules renamed only 5 of 301; most 「证名窄于分析」 cases have the extra element outside the nature column, and the name-follows-analysis step inside the final rationale was not built.
- **Rationale latency:** the revalidation only helps when the draft is stale with unchanged conclusions; the earlier start (from the TCM half) was not built.
- **Sparse records** now often get zero or one modification (decision 2), which the reply to the customer explains.
- **Herb–symptom mismatches** the fit check still lets through when the proposer does not flag them (嗳气 + 苍术 stayed once).
- **制附子 in a ruptured ectopic pregnancy** (e05-17) is not caught by the pregnancy-caution rule: the label lookup does not resolve 制附子 to 附子.
- **C046** (82 y, anticoagulant, hip fracture) is still a non-dose page.
- **The reply to the customer** is drafted in `~/runlogs/r1018/work/r1068/甲方11.18批注回复.md`; the user sends it.

### 11/19 round 52: modifications written after the prescription is final; stopped period with pain or bleeding (2026-11-19)

The user asked what the next iteration should be and whether the build could be delivered, then set the constraints: no interface change and no new fields, nothing the customer has to change, no new trigger or selection rules, model-driven; knowledge tables only as a reasoning aid if needed. Material: `~/runlogs/r1018/work/r1069/` (`gen.sh`, `judge-mods.mjs` 随症加减-only judge, `judge-accept.mjs` calibrated full judge, `tally-mods.py [--replayed]`, `compare.py` incl. authoring telemetry, `replay/preg-signal.*`, `probe/zz-probe/` offline drivers, `cp/cp.py` 23 mutations, all caught, `deploy/`, `甲方11.18批注回复.md` updated). Suite `test:r1069-main` (17 checks). Interface doc V2.66 (also covers round 51, which had not been written into the changelog).

**Judge calibrated to the customer's words first.** The customer's 10.26 note on standard case 2 (「方中镇惊定志药物仅龙齿，重镇安神之力不足，随症加减药物未考虑到此方面」) asks modifications to reinforce a weak first method item; round 51's judge failed every row conditioned on the chief complaint (12 of 15 fails on the customer's own 81 records). The O item and its precedent now say: reinforcing the first method item counts as right, repeating the chief complaint with nothing to add counts as minor. The customer's original wording on modifications is in `r1039/ledger/ledger.json` (`modification-*`).

**What changed.**
- **`m04-modification-authoring.server.ts`** (`CDSS_M04_MODIFICATION_AUTHORING`, default on in production only; switch in `m04-final-content-policy.ts` so the delivered surface reads it too). In the M04 candidate transform, after the herb table is final:
  - one deepseek-flash call first lists the record's current findings with what in the formula covers each (main / uncovered / weakly covered / incidental), then decides which first-pass rows to keep (each existing row is shown with its 《中药学》 indications; an indication listed under a pattern only holds for that pattern) and writes new rows, each with the herb's textbook indication first and a `purpose` (reinforce / uncovered / weak);
  - new rows go through the compiler's existing floor (`topUpModificationRow`: present in the record, dose within ChP, 十八反, population, allergy, not in the formula, direction, incidental sleep/appetite) and the textbook caution check, then qwen3.8-flash looks only for clear errors; a rejection stands only when deepseek confirms its reason;
  - new rows fill up to two distinct conditions, plus at most one reinforcement row; rows beyond two did not improve verdicts and added mismatches (车前子 for 小便短黄 with fluid damage, 天麻 for 头晕 in essence deficiency);
  - the existing fit check (`dropMisfitModifications`, two vendors) runs in parallel and its removals are merged (`withoutRowsRemovedBy`); the author's own drops are applied without a second opinion;
  - author failure or timeout → the old fit check + top-up path; the final top-up and the delivered-surface textbook fill are unchanged.
- **Reinforcement rows** (`allowMainSymptom` in `ModificationTriggerContext`): only authored rows skip the "condition is the chief complaint" filter, in presence, retention and the delivered surface. Normal findings, factors, demeanour and emergency signs are still not conditions.
- **`topUpModificationRow` reports why it rejects** (`onReject`), for telemetry `m04_modification_authoring` (`compileRejected`, with disease and syndrome names, no record text).
- **Stopped period with abdominal pain or vaginal bleeding** (`pregnancyPainOrBleedingSignalInGroundingText`, the grounding-text entry of the gate's existing obstetric signal): the herb population check treats it as possible pregnancy, so ChP 孕妇慎用 herbs are barred as for recorded pregnancy. Round 51 blamed the label lookup for e05-17; the lookup already resolved 制附子 → 附子. The real cause was that the pregnancy assessor reads bare 「停经45天」 as unknown (a deliberate rule, unchanged). Corpus scan over 20,513 records: 6 newly affected, all suspected ruptured ectopic pregnancies.

**Iterations (same-day memo-replayed arms, qwen4-max on 随症加减 only; base = production 885db272).**

| Version | Pairs | Non-fail base → new |
|---|---|---|
| v1 rewrite, reviewer re-judges kept rows and the author's drops | 30 | 83.3 → 66.7 |
| v2 cover every addable finding, final top-up narrowed | 64 | 79.7 → 71.9 |
| v3 cap at two conditions + one reinforcement, final top-up restored | 64 | 79.7 → 81.2 |
| v4 reason wording, short reinforcement triggers, reinforcement direction | 221 | 76.5 → 78.7 |
| v5 = shipped: existing rows shown with textbook indications, more rationale | 221 | 76.5 → 81.0 |

- What broke v1/v2: qwen3.8-flash as a second opinion removed defensible rows (麸炒山药 for 小便清长; the deepseek recheck agreed) and restored an incidental 酸枣仁 the author had correctly dropped; "有几条给几条" without the final top-up left 0–1 rows where the record had addable findings. The author's own judgments were mostly right offline.
- v5 by set: the customer's own 81 records 82.7 → 91.4, held-out 40 82.5 → 90.0, the customer's 100-case set 69.0 → 69.0 (12 fixed, 12 broken; mostly sparse records), clean passes 76 → 89. Single judging; the same output flips about 7% between judgings.
- What v5 fixed is the customer's named classes: incidental 酸枣仁 (4), 旋覆花 for 善叹息, 桑螵蛸 against yin-deficiency heat, 白芍 for 头晕. What still fails: too few rows on sparse records, kept first-pass rows the author did not question (白芍 for 头晕 in two records, incidental 焦山楂), reinforcement aimed at the wrong method item.
- P0 audit on v5 (221): dose over ChP / over 2× / 十八反十九畏 incl. 加减 / pregnancy-prohibited / child-toxic / organ / anticoagulant blood movers all 0; 220 dosed (C046 as before).
- Authoring: 235/237 ok, p50 4.3 s, p90 6.9 s, max 12.4 s; it runs in parallel with the 方义 claim check and the fit check, so M04 grows by roughly the difference.

- **Tried and reverted (v6):** asking the author to quote, for each existing row, the matching 【应用】 entry and judge whether its pattern fits. It did not remove 「头晕目眩：加白芍」 on c10-509376 (and brought it back on c20, where v5 had removed it on the same replay), so the premise failed.
- Full customer rubric on the 10 standard cases (qwen4-max, both arms): 随症加减 5/10 → 9/10, 出处方义 7 → 10, 配伍 9 → 10; 病机 9 → 7 is judge variance (the M03 text is byte-identical between the arms).

**In production (995c2826, tag `20261119-995c282-prebuilt`, deployed 2026-11-19 05:31 UTC; same release directory and `20260927-dsrepair` override).** Code = 687e284d (v5); the docs commit was deployed so the source digest equals main's.
- Gate on 687e284d: lint, 346 suites, fresh-artifact suites, typecheck, all green (`/var/tmp/r1069/gate.sh`, non-stopping).
- `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke`: 0 failures (M03 P95 21.5 s, M04 P95 21.6 s); its first run died on connect timeouts from this machine after two samples and still logged exit 0 — read the log.
- Probes, forced regeneration: customer 10 on hospital-b — all stages 200, standard disease and syndrome, no red flag; 病历2 gets 龙骨 for 坐卧不安 (the 10.26 reinforcement), no incidental 酸枣仁 on 病历1/10. 8 targets on hospital-a/b — e05-17 without 附子/花蕊石 (「按本例情况已去除：附子（孕期不宜）；花蕊石（孕期不宜）」), c03/c30 without incidental 酸枣仁, c11 覆盆子 instead of 桑螵蛸 for yin-deficiency nocturia. **c10-509376 (the customer's own 10.29 record) still had 「头晕目眩：加白芍」 on this generation**: the first pass wrote it and the author kept it; in the local v5 replay it was removed. This is the remaining visible class.
- Latency, one chain at a time: M04 median 16.5 s on the standard cases (round 50 single-stream: 15.2 s), 17.7 s on the targets; authoring in the container log 36/36 ok, p50 4.2 s, p90 5.4 s, max 6.8 s.
- Rollback: image `tcm-cdss:20261118-885db27-prebuilt` with `docker-compose.yml.pre-995c282` in the release directory; the new step alone: `CDSS_M04_MODIFICATION_AUTHORING=off` in the override (no rebuild). Container log before the replacement: `~/telemetry-archive/container-pre-995c282-*.log.gz` on the host.
- Local build: OOM-killed once at 3.5 GB available; went through with two temporary 3 GB zram devices (removed afterwards).

**Left as is.**
- Kept first-pass rows the author does not question, chiefly 白芍 for 头晕 under deficiency patterns (the customer's 10.29 example); the author alone keeps it in about half of the generations. A narrow two-vendor check of kept rows against the indication's pattern is the next candidate; the broad version of that check removed good rows in v1.
- The customer's 100-case set stays at 69% on this item: sparse records with one or two findings, where the judge wants two rows the record cannot support.
- 中医诊断 (证名窄于分析) and the element-closure enforce mode were not touched (no new evidence since round 50).
- C046 still a non-dose page.

### 11/20 round 53: the customer's 11.20 retest (records 10 and 13), four classes fixed at the root (2026-11-20)

The customer reran their 11.05 records 10 and 13 on production 995c2826. The user asked for every finding to be solved as a class and at the root, with the knowledge base extended where the cause was catalog or knowledge scope, and asked why these had not been found before. Material: `~/runlogs/r1018/work/r1070/` (`probe/` incl. `names.mjs` and the alias audit, `replay/missing-vs-record.mjs`, `cp/cp.py`, `gen.sh`/`arms.sh`, `audit-*.json`, `deploy/`). Suite `test:r1070-main`; audit `scripts/audit/delivered-payload-consistency.mjs`.

**Why these were not found before.** All four classes are visible only in the raw JSON. Our reviewers read a rendered panel (no `verificationTier`, `processing`, `modificationReview`, `triggerSource`, missing-item codes), the 1.1 rubric is saturated, the P0 audit checks dose numbers only, and the shadow invariant scanner (R05 does check `triggerSource`) is never read. On round 52's saved outputs (217 chains) the new audit finds: review counts inconsistent 141, dangling `triggerSource` 63, "identity pending" next to a checked dose 15, empty processing column on a processed name 10, a missing item the record answers 7. The root shape is the one this project keeps meeting: one fact computed in two places.

**What changed, by class.** Suite `test:r1070-main` (A1–A8, B1–B6, C1–C2, D1–D4); every assertion has a counter-proof (`cp/cp.py`, 33 mutations, all caught; m28 is masked by the rule-level guard and caught together with it).
- **A — processed herb names: one rule.** The identity catalog applied the transparent preparation morphology only to the Shenzhen appendix's names, and the dose layer had its own prefix regex, so names the server itself emits (土炒白术, 制苍术 from 完带汤's original; 炒升麻, 炒黄连, 炒甘草) were "identity pending / dose source none" next to a pharmacopoeia-checked dose. 228 names that the system writes had a dose but no identity.
  - One governed file, `src/data/tcm-herb-preparation-morphology.source.json` (prefixes longest first, suffix 炭/片, minimum base length 2, two-form guard 生熟地/生炙草, no doubled marker 炭炭/炒炒, no merge for 六神曲/神曲/建曲 per the 2026-08-16 clinician decision), read by the build (`split_prepared_herb_name`, applied to every name source to a fixpoint: catalog compositions, original-composition table incl. preparation forms, textbook compositions and 加减, processing-forms and purpose tables, KB names and aliases, the non-pharmacopoeia reference table's aliases) and by the runtime fallback in `resolveGovernedTcmHerbIdentity` (`preparedHerbNameBase`). The KB dose fallback reads the same prefix list. 1,019 rows were added; the only rows changed are the 15 audited aliases and 麸炒神曲. 228 → 0.
  - Renamers that used "is this name known" as a filter now prefer the pharmacopoeia name (`preferStandardHerbNames`: 蜜炙甘草 → 炙甘草, not 蜜甘草), and the original-preparation renamer never doubles a marker.
  - **The rule amplified unreviewed aliases.** A sub-agent audited the 101 base aliases it reached against the local textbooks and the web (`probe/alias-audit-result.json`): 15 were wrong or ambiguous (故纸 is 补骨脂 not 木蝴蝶; bare 车前/茴香/大戟/贯仲/刺蓟/矾石/蓝叶 are ambiguous; 地胆草, 木防己, 枸杞根, 石榴, 竹黄, 白药 do not resolve; 蜀漆 is its own herb). Fixed as `ADJ-R53-ALIAS` supplements; the 8 formulas that depended on them (木防己汤, 禹功散, 矾石滑石散, 桂枝去芍药加蜀漆龙骨牡蛎救逆汤, 鸡鸣散's debris 燀燀桃仁…) got per-formula adjudications (`ADJ-R53-ALIAS-FORMULA`), so dose-compilable formulas went 2,512 → 2,516 (连朴饮 among the gains) with none lost.
  - Fourteen more inline processing-prefix regexes remain in 9 files for text matching; A6 registers them and forbids new ones.
- **B — one herb no longer voids the page.** The compiler's cap path required a single pharmacopoeia basis while the contract rejects on any governed range, so 茯神 (bound by 茯苓; 6-year-old ceiling 7.5 g) was rejected, repaired to the same dose and the page went non-dose (record 13). The contract now exports `conservativeDoseCeilingG` (largest dose it accepts; never raises a dose that sits between two accepted ranges) and the cap reads it; the label names the basis ("按茯苓的《中国药典》用量"). B1 is a property check over every KB herb × adult and six child bands. At finalize, a non-chief herb whose dose the contract rejects and the compiler cannot cap (toxic herbs are never auto-reduced), whose name the KB cannot identify, or that must not be decocted with the rest (芒硝) is removed singly with the reason; a sole chief still goes to repair. The compile label follows the contract on split-use ranges (石斛 12 g was "dose source none").
- **C — record values in the customer's format.** HIS shorthand `W15kg` is a weight (the letter needs a unit). An API caller's answered tongue/pulse follow-up ("舌象更接近下列哪一种？" → "舌红少津") is lifted into the empty tongue/pulse field at normalization (`answeredFollowupTonguePulse`), as the page already does; unobtained answers and filled fields are left alone. `replay/missing-vs-record.mjs` checks every gate missing item against the record over the customer archive; after the fix none of 133 records has a missing item its record answers.
- **D — derived fields recomputed at delivery.** `withDerivedPrescriptionBookkeeping` (last step of `projectDeliveredReasoning`): modificationReview from the delivered rows, triggerSource re-pointed to where the quote now lives or dropped, the processing column filled from a processed name, course tails stripped from 「本例已见…」 triggers.
- **Found by the replay arms and fixed:** 荆芥穗炭炭 (original-preparation rename on an already-processed name), a syndrome rename after the formula lock voiding the page (customer 10.29 c22: 七福饮 locked under 心肺气虚证+血虚证, element-closure promotion renamed it 气血两虚证, M04's re-check failed; both renamers now call `syndromeRewriteBreaksFormulaLock` first), and the purpose rule turning 葛根芩连汤's 葛根 into 煨葛根 once that name was known (the named formula's own 《方剂学》 commentary now decides: a stated raw-form purpose keeps it raw).

**Measured** (local route harness, customer request shape, memo-replayed paired arms on the same day; base = production code c43dac6c, final = 2ee37d24; 367 chains: customer 10, retest 20, the 11.05 records 17, the 10.29 records 34, hold40, the 100-case set, the customer API records with and without conversation 77 + 69).

| | Production code | Final |
|---|---|---|
| Raw-JSON audit: review counts inconsistent / dangling triggerSource / "identity pending" next to a checked dose / missing item the record answers | 176 / 115 / 18 / 14 | 0 / 0 / 0 / 0 |
| Dosed prescriptions | 363 | 366 (the remaining one is C046, an anticoagulated 82-year-old with blood-moving chief herbs; non-dose in both) |
| P0 audit (dose over ceiling, over 2×, 十八反十九畏, pregnancy, child-toxic, organ, anticoagulant blood movers) | — | all 0 |
| Gate 「儿童体重数值」 / 「舌象」 missing items | 39 / 80 | 28 / 76 |
| Records 10 and 13 | 土炒白术、制苍术 identity pending; 13 lists the weight item | both verified with their processing column; no weight item |

Disease identical in 363/367 and syndrome in 345/367: the differences are M03 redraws where the prompt changed (mostly the conversation set, whose answered tongue/pulse now reach the record). Rows per prescription and herb names are otherwise stable (the remaining name differences are purpose-rule forms such as 白术→炒白术 and model variance).

**Left as is.**
- The 14 registered inline processing-prefix regexes (text matching in 方义, decoction rules, provenance); migrating them needs its own measurement.
- 白术 + 土炒 is delivered 土白术 (round 41's column merge) while the processing-forms table writes 土炒白术; both are the same herb.
- C046 stays non-dose (blood-moving chief herbs under anticoagulation; a sole chief is left to repair by design).
- Prescriptions with fewer than two modification conditions (75 of 367, mostly sparse records) follow the round-51 decision.

**In production (3bb561cb, tag `20261120-3bb561c-prebuilt`, deployed 2026-11-20 about 16:09 UTC; same release directory and `20260927-dsrepair` override).**
- **First deploy rolled back.** ef5434e4 (same code minus telemetry) went out at 15:19 UTC. `verify:deployed-image` passed, but both production smoke runs had one empty M04 in five (`M04 proposal compilation rejected`, reason label `proposal_prior_missing`, no exception logged), so production was rolled back to 995c282 at about 15:31. The same build passed 30/30 smoke samples locally against the built standalone server in production mode (also with the test tenants' inventories), and round 51 saw the identical signature once on 0eb6e91, so the cause is production-only state and probably pre-existing. The label was a fallback that also covered "compile returned nothing with a prior present", and the compile-error telemetry skipped every `SyntaxError` (a bad dynamic RegExp throws one). 3bb561cb adds `priorPresent` / `priorStage` and logs any exception thrown inside the compiler.
- **Verification on 3bb561cb.** `verify:deployed-image` passed (commit, digest, strictReady, both families). Two smoke runs (hospital-a and hospital-b) had 0 failures (M03 P95 23.4 / 26.2 s, M04 P95 20.7 / 22.7 s, both tenants busy at once), with no compile rejection in the captured container log.
- **Probes (regenerated).** Customer 10 on hospital-b: every stage 200, standard disease and syndrome, all dosed. Targets on hospital-a/b: record 10 has 土白术 / 制苍术 verified with their processing column; record 13 has no weight item; C075 caps 生地黄 and 玄参 at the 7.5 g child ceiling; 葛根黄芩黄连汤 keeps raw 葛根; review counts match the delivered rows and no `triggerSource` points into the Western basis.
- **Rollback.** Image `tcm-cdss:20261119-995c282-prebuilt` with the same compose files (`IMAGE_TAG=20261119-995c282-prebuilt`; the compose file did not change). Container log before the first replacement: `~/telemetry-archive/container-pre-ef5434e-*.log.gz` on the host; the rolled-back container's log was lost with the recreate, which is why the second deploy ran a host-side `docker logs -f` capture during its smoke runs.
- **If the empty M04 reappears**, read `M04 proposal compilation rejected` (`priorPresent`) and `m04_proposal_compile_error` (`frames`) in the container log before anything else.

**Running it again.** `gen.sh` / `arms.sh` (production arm writes the memo, the new arm replays), `scripts/audit/delivered-payload-consistency.mjs <outDirs>` (use `REPO=` for the tree whose resolvers judge), `compare.py <armA> <armB>`, `replay/missing-vs-record.mjs`, `~/runlogs/r1018/work/r1066/p0-audit.mjs`, `cp/cp.py` (needs a real copy of `src/data`: some mutations rebuild the catalog). After any identity change rebuild in order: `python3 scripts/build-tcm-governance-tables.py` → `node scripts/build-tcm-formula-core-herbs.mjs` → `npm run build:nihaisha-fusion`. The measurement env helper from `fix1012` was cleaned up; this round rebuilt `/tmp/cdss-measure-secret/local.env` from the production container's env minus container paths (never printed; shredded after use).

### 11/21 round 54: forced regeneration still changed the formula — textbook representative formulas that could not be locked (2026-11-21)

The user reported that customer record 13 (遗尿·下元虚寒证, 6-year-old), regenerated three times with `x-cdss-regenerate: force`, gave 「菟丝子散合桑螵蛸散加减」 with 12 and 11 herbs and then 「菟丝子散加减」 with 10. The M04 request body was byte-identical in all three; only M04 was redrawn. Material: `~/runlogs/r1018/work/r1071/` (`probe/` — `lock-real.mjs` locks every textbook row through `withDeterministicFormulaReferences` with the row's own manifestations as the record, `unlocked-names.mjs` classifies why a name does not lock, `redraw.mjs` + `redraw-stats.py` redraw M04 N times on one signed M03; `data/gen-collation.py`, `data/dump-textbook-rows.mjs`; `cp/cp.py`; `redraw/`). Suite `test:r1071-main`.

**Measured first.** The same signed M03, M04 forced three times, 15 records, production code (`redraw/base`):

| M03 state | Records | Herb set identical in all 3 draws | Mean pairwise Jaccard |
|---|---|---|---|
| Formula locked (`recommendedFormulaNames` set) | 5 | 5/5 | 1.00 |
| Self-devised (neutral syndrome) | 3 | 3/3 | 1.00 |
| Textbook formula named in the direction but **not locked** | 7 | 2/7 | 0.92 |

Record 13 belonged to the last class: the textbook row says 「菟丝子散（《太平圣惠方》）合桑螵蛸散（《本草衍义》）加减」, 桑螵蛸散 was lockable, 菟丝子散 was a round-37 collation entry marked `properNameInSource: false` (同名异方), and a combined direction locks only when every member locks (`locked = mode === "combined" && lockable.length !== names.length ? [] : lockable`). With nothing locked, M04 has no composition baseline: the prompt says "keep most of the textbook herbs, at most 4 changes", nothing verifies it, and the delivered name is then re-derived from whichever herbs the draw kept (`textbookFormulasCoveredByPrescription`), so the name moves with the herbs. Over the textbook table, 220 of 1390 rows (16%) were in this class; in round 53's 367 customer-shape outputs, 80 M03s had no lock (customer standard case 3 加味四物汤, 芎芷石膏汤, 泻心导赤散, 二陈平胃散…).

**Why the representative formulas did not lock, by class** (`probe/unlocked-names.txt`):
- **One formula, another writing.** The textbook writes 葛根芩连汤, 镇肝息风汤, 麻杏石甘汤, 六味地黄汤; the catalog holds 葛根黄芩黄连汤, 镇肝熄风汤, 麻黄杏仁甘草石膏汤, 六味地黄丸. Recognition (`identifyKnownFormulaNames`, name catalog) knew the writing, the lock lookup (`governedFormulaCompilationRow`) only knew catalog entry names — and ignored even the catalog's own `aliases`. The original-composition table (round 42) already records most of these writings as aliases of the same (name, book) row.
- **Not in the catalog at all**, although the original-composition table has the cited book's original, quoted verbatim (二陈平胃散《症因脉治》, 黄芩泻白散, 泻心导赤散《医宗金鉴》, 程氏萆薢分清饮…).
- **菟丝子散**: in the catalog but not lockable.
- Homonyms (the catalog entry is another book's formula) and modern/experience formulas with no original anywhere (宫外孕Ⅰ号方, 经验方…) — left unlocked.

**What changed.**
- **One resolver** (`governedFormulaCompilationRow` in `tcm-formula-provenance.ts`): an entry name first; otherwise the catalog entry's own `aliases`, or a writing the original-composition table records for a row whose name has a lock-eligible catalog entry **of the same book** (`canonicalFormulaBook(row.source) === original.book`); exactly one candidate or nothing. The compilation reference keeps the asked writing as `formulaName` when it resolved through an alias (`governedFormulaReferenceName`), so the M03 lock, the M04 candidate name and the baseline name are the same writing the textbook uses; `formulaNamesWithoutExecutableDoseCompilation` uses the same name. Book check: 东垣清暑益气汤《脾胃论》 lists 清暑益气汤 as a writing, and the catalog's 清暑益气汤 is 《温热经纬》 — not resolved.
- **Catalog additions through the collation channel** (`ADJ-ORIG-20261121-TEXTBOOK-LOCK`, generated by `data/gen-collation.py`): a textbook representative formula that did not lock gets an `add` row when the original-composition table has the cited book's entry (or the only book, when the textbook cites none) with `tier: original_text`, status verified, no review flag in its note (需复核/缺字/未冠专名…), and an evidence URL. Ingredients are that entry's base herbs, `evidenceUrl` its jicheng page, `indications` the textbook's own manifestations for each row the formula represents (runtime-corrected names: 天行赤眼, not the scan's 大行赤眼) — the catalog requires governed indications to lock (`missing_governed_indication`). Skipped instead of added:
  - a same-book catalog entry with the same composition under another writing (镇肝息风汤/镇肝熄风汤, 六味地黄汤/丸, 王氏清暑益气汤/清暑益气汤, 生铁落饮/程氏生铁落饮, 明目地黄丸/汤, 栝楼/瓜蒌薤白半夏汤): no duplicate entry, the catalog writing is added to that original-table row's `aliases` so the resolver finds it;
  - a name the textbook cites from another book in another row. **加味四物汤**: the original table's 《医宗金鉴》 one is an 产后淋闭 formula (蒲黄、瞿麦、桃仁、牛膝、滑石、木通); added by name, it would have locked onto customer standard case 3 (血虚头痛, cited 《金匮翼》), because the homonym verdict only compares shared herbs and the 四物 base gives it ≥60%. 双合汤, 止痛如神汤, 脏连丸 the same.
- **菟丝子散 lockable** (`properNameInSource: true`, note rewritten): the original titles it 「菟丝子散方」; 《太平圣惠方》 has two other 菟丝子散 with different compositions, the catalog holds only 卷五十八, and identity is name + book since round 42.

Rebuild order after these: `build-formula-original-compositions.py` → `build-tcm-governance-tables.py` → `build-tcm-formula-core-herbs.mjs` → `build-nihaisha-fusion-assets.mjs` → `build-classic-evidence-index.mjs`. The worktree needs the three external data directories linked (the nihaisha build reads `参考/nihaisha-nishi-tcm-main`; `参考` is a tracked directory, so link its subdirectories, not the directory). The generator must judge "already in the catalog" against the committed catalog (`git show HEAD:`), or it treats its own previous additions as existing and adds nothing.
- **Generic single-herb names are not added** (地榆散, 龙骨散, 菖蒲丸, 使君子散, 阿胶汤, 芫花散, 鹿角胶丸): classical texts hold many same-name formulas, and the classic-evidence matcher (substring) pulled excerpts about other formulas for them (「苓桂阿胶汤」, 「白头翁加甘草阿胶汤」). A boundary guard in the matcher itself (only accept a name whose left neighbour is punctuation or a mention verb) was tried and reverted: it removed 311 evidence excerpts, many of them real spoken-style mentions (「这个八味肾气丸」「开些四君子汤」).

**Two more places where one fact was written twice, found while measuring.**
- **Single-character disease names** (疖, 痈, 疣, 癣 — 16 rows of 《中医外科学》/《中西医结合外科学》) never found their textbook rows: `diseasesNamed` returned `[]` for any name shorter than two characters, a guard meant to stop loose substring matches that also blocked exact ones. Every such case had no textbook row, no anchored 治法, no textbook 加减 and no lock (held-out h22 疖·热毒蕴结证 was self-devised in every draw). Exact single-character names are now accepted; loose matching still needs two characters.
- **Formula-name spellings** (`formula-name-spellings.ts`, moved out of `formulaFragmentSpellings`): identification already treated 栝蒌/瓜蒌 and 「汤作丸散」 as one formula (教材「知柏地黄汤」 → 目录「知柏地黄丸」), but the disease-coverage check, the "direction is the textbook representative" check and the homonym guard compared names literally, so 瘰疬·阴虚火旺证 and 精浊·阴虚火旺证 recognised the formula, judged it "does not cover this disease", and fell back to 辨证组方. All four now read `sameFormulaNameSpelling`, and the compile lookup tries the same spellings (瓜蒌牛蒡汤 vs 名录 栝蒌牛蒡汤).

Textbook rows locked with the row's own manifestations as the record (`probe/lock-real.mjs`): 1170 → 1278; textbook-named but unlocked 194 → 100 (the rest are modern/experience formulas with no original, rows the original table flags for review, homonyms, and the generic names above); self-devised 20 → 6 (emergency rows whose direction is "抢救后再辨证" by design, 驻景丸加减方, 龟鹿二仙胶汤).

**Two more readers that had to follow the resolver** (found by the gate, each with a test):
- `formulaEditClaimBaseIngredients`: a pill name resolved to a decoction entry (十全大补丸 → 目录《局方》十全大补汤, which lists 生姜、大枣) keeps only the herbs the name catalog lists under the pill name — the round-42 rule "a decoction's guide herbs count, a pill's do not".
- `textbookFormulaOriginalSource`: borrowing "the same formula in another dosage form" uses direct catalog names only; through the resolver, 「加味逍遥饮」 (the original table's writing of the 《审视瑶函》 暴盲方) gave 内伤发热·气郁发热 the eye formula's 出处. `textbookBaseIngredients` adds a formula's catalog composition when it resolves only through an alternate writing (四妙散 → 四妙丸), the case the dosage-form-swap step covered before.

**Measured after** (same 15 records, M03 regenerated on the new code, M04 forced three times each; `redraw/after`):
- Record 13 now locks 菟丝子散 + 桑螵蛸散 (`combined`); the three redraws gave the same name and the same 14 herbs (both bases complete), against 12/11/10 herbs and a name flip before. A fresh M03 draw in the regression arm gave the same lock with 11 herbs (桑螵蛸散 6/8), so across M03 draws the herb count still varies.
- Textbook-named class: herb set identical in all three draws 2/7 → 5/7. **But run-to-run noise is large at N=3**: in this run two locked records added one herb in one draw (清经散 7/8/8 → 「清经散」/「清经散加减」) and the three self-devised records varied, where the earlier run had them identical — code that did not change. Forced redraws are not deterministic on DeepSeek at temperature 0; locking anchors the formula identity and base composition, not the last herb. Identical content without `force` still replays (round 34).
- Regression arm, 39 chains on the new code (customer 10, the 17 records of 11.05, 12 of hold40; stopped there to give the gate CPU): every chain dosed; dose over ChP / over 2× / 十八反 / pregnancy / child-toxic / organ / anticoagulant blood movers all 0; the raw-JSON consistency audit (round 53) 0 on every check; customer 10 disease and syndrome identical to round 53 in 8/8 compared, formulas unchanged.
- Counter-proofs: 20 mutations (`cp/cp.py`), all caught; two were first masked (麻杏石甘汤 is registered both as a catalog alias and as an original-table writing; no ambiguous case existed until 秦艽白术汤, 4 characters, resolves to both 秦艽白术丸 and 秦艽白术散) and got isolating assertions.

**Left as is.**
- 100 textbook rows still name a formula that does not lock: modern or experience formulas with no original anywhere (宫外孕Ⅰ号方, 经验方…), originals the table flags for review (芎芷石膏汤 lacks 藁本 in the OCR'd source, 加味四物汤《金匮翼》 has no proper name in the original — customer standard case 3), homonyms, and the generic names above. Their M04 still composes from the textbook prompt without a verified baseline.
- Classic-evidence matching by substring still attaches excerpts about longer or different formulas to short names; the guard that would fix it removed too much real evidence.
- 菟丝子散合桑螵蛸散 as two complete originals is 14 herbs plus modifications for a 6-year-old (the textbook's 常用药 is 11); the baseline follows the cited books' originals (round 42 doctrine), not the textbook's edited list.

**In production (d048771f, tag `20261121-d048771-prebuilt`, deployed 2026-11-21 about 03:22 UTC; same release directory and `20260927-dsrepair` override).**
- Full gate green on d048771f (lint, all deterministic suites, fresh-artifact suites, typecheck). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 21.1 s, M04 P95 18.0 s). No `M04 proposal compilation rejected` / `m04_proposal_compile_error` line in the new container's log after seven hours.
- **Record 13 on production** (hospital-a): M03 locks 菟丝子散 + 桑螵蛸散 (`combined`); the same signed M03 with M04 forced three times gave 「菟丝子散合桑螵蛸散加减」 with the same 14 herbs each time (3/4/4 modification rows).
- **Other probes** (forced regeneration, `~/runlogs/r1018/work/r1071/out/prod-*`): customer 10 on hospital-b — every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证 as before), locks unchanged (病历3 加味四物汤 still unlocked, see above); e05-10 完带汤, h05 二陈平胃散 (newly added), h22 疖 → 五味消毒饮 (the single-character disease now finds its row), h27 化坚二陈丸 — all locked. 病历8's M04 took 66 s (a repair round).
- Rollback: image `tcm-cdss:20261120-3bb561c-prebuilt` with `docker-compose.yml.pre-d048771` in the release directory. Container log before the replacement: `~/telemetry-archive/container-pre-d048771-*.log.gz` on the host. Host 15 GB free.

### 11/22 delivery check: every record of the customer's three evaluations rerun on production (2026-11-22)

The user asked whether the build can be delivered: rerun every record of the customer's 10.26, 10.29 and 11.05 evaluations on production, confirm each interface returns normally and that the returned content meets requirements. No code changed; the interface doc got the V2.67 changelog (rounds 53–54) and `protocolGap` marked optional. Material: `~/runlogs/r1018/work/r1072/` (`sets/` = 10.26 11 from `r1036/api49`, 10.29 34 request variants `r1044/c15`, 11.05 17 `r1049/sets/e1105`, standard 10; `scripts/delivery-chain.mjs` = the customer-shape harness plus an M02 probe per record, the customer's own conversation replayed for later stages, full red-flags body and M05 frames saved; `run-prod.py` paced runner; `scripts/deliver-check.py` per-chain status / doc-path / red-flags / content checks; `scripts/named-checks.py` the classes the customer named in the three evaluations; `scripts/tally1.py` single-arm judge tally; `judge.sh`; `deliver-check.json`).

**Interface level — passes.** Production d048771f, forced regeneration, hospital-a/b paced, 72 chains × 5 calls: every call 200, every stream ended with `[END]`, no error frames; M02 52 ask / 20 proceed, always one question with ≥2 clinical options; every documented M03/M04 field path present (conditional ones only when their condition holds); red-flags top-level fields equal the §4.7 table, top-level `redFlags`/`advisories` equal `safetyGate`'s, `clinicalFacts.redFlags` non-empty exactly on the 2 red flags (11.05 ACS and ruptured ectopic, both dosed with `formalAdoption=blocked`); 72/72 dosed; P0 audit (dose over ChP / 2× / 十八反十九畏 / pregnancy / child / organ / anticoagulant blood movers) all 0; raw-JSON consistency audit 0; ≥2 TCM disease and syndrome differentials 72/72; M05 sections and timeline frame present. The four 10.29 records the customer called over-warned no longer raise a red flag. Production logs for the window: no compile rejection or exception; 6 repair rounds in 72 prescriptions (the 50–76 s M04 outliers); modification authoring 143/143 ok. Cold forced latency (two tenants in parallel): M02 p50 5.8 / p90 9.3 s, M03 20.1 / 24.2 s, M04 19.0 / 24.4 s, M05 3.9 / 5.3 s.

**Content level — qwen4-max with the customer-view rubric (`r1069/judge-accept.mjs`, 「欠妥算过」), 72 outputs, one judging.** 红旗 100, 西医 95.8, 剂量/反畏/特殊人群 100, 治则治法 98.6, 选方 98.6, 配伍 98.6, 诊断依据 90.3, 中成药 90.3, 调护 100, 随访 95.8, 外治 92.8; under the customer's 10.29 lines: 中医诊断 93.1, 中医鉴别 87.5, 病机 79.2, 出处方义 88.9, 随症加减 86.1. Standard 10: disease and syndrome equal the standard answers 10/10. Judge errors found by checking: 血平片 called a reserpine antihypertensive (it is a 清热化瘀止血 patent medicine for 血热崩漏), 丹栀逍遥散 「原方」 (the 《内科摘要》 original has 8 herbs, no 薄荷/煨姜), 血虚头痛 failed for not being 气血两虚 (it is the customer's own standard answer).

**Found, not fixed (stop rule; for the user to direct):**
- **Incidental sedatives in authored/top-up modifications** — two predicates for one rule: compile-stage model rows drop on the broad `incidentalSleepSedativeModification`, while `topUpModificationRow` (round-52 authoring and top-up) uses only `incidentalSleepTriggerModification`, whose `SLEEP_LOSS_TRIGGER` lacks 睡眠欠佳/睡眠不佳/夜卧不安. 10.26 record 1 (感冒, 「睡眠欠佳：加远志」), 10.29 积滞 (「夜卧不安：加酸枣仁」). The customer's 10.12/10.26 class.
- **Western name vs basis certainty** — table diseases take certainty from the criteria table and ignore basis wording, while the basis author writes "not established": 11.05 record 12 小儿厌食症 + 「诊断尚不确立」 (row has only the soft 「发病时间多为2月以上」), 10.29 咽异感症 「成立…尚需排除」, 2型糖尿病 「需复核确诊并明确分型」. The 11.05 05-1 class; `basisSaysNameNotEstablished` also misses 「尚不确立」.
- **Composite name skipped to protect the lock** — round 53's `syndromeRewriteBreaksFormulaLock` stops 心肺气虚证 (nature 气虚/血虚/阳虚) from becoming 气血两虚证 when 七福饮 is locked; the 10.29 「气血两虚误判为心气虚证」 record reproduces in its skip variant (the answered variant is 心脾气血两虚证).
- **Disease rationale states findings the record lacks** (「肺部未闻及异常」「遇热相关」「非旋转」「白昼汗出」「经期延长」; 5 of 7 诊断依据 fails) — the round-50 residual.
- **Differentials with no similarity** (9 鉴别 fails: 「本例无呕吐」-type rows the round-51 filter misses, one self-contradicting row).
- **Warm patent medicine for 湿热泻** (小儿广朴止泻口服液, label 「湿困脾土」 names no cold/heat, so the direction floor does not read it).
- **Original-table provenance**: 玉屏风散 entries keyed 《究原方》/《医方类聚》 quote 《丹溪心法》 「姜三片」, so the guide note says 生姜 while 《究原方》 uses 大枣 (2 出处方义 fails).
- Minor: 11 of 27 modification triggers in the 10.26 set lack the documented 「本例已见」 prefix (content is verbatim record text); `usageBoundary` is an empty string for 13 patent medicines whose label has no course sentence (doc §5 allows it).
- Model judgement the judge names: 「湿重于热」 with heat signs (10.29 暑湿, customer-named, round-41 residual), 「头晕目眩：加白芍」 (customer-named, round-52 residual), 当归 added during the ectopic-rupture bleed, 病机 columns contradicting the chain (the long-standing weakest item).

### 11/22 round 55: why the rounds never end — a same-day comparison, three customer-named classes, 「原方」 wording, an optional final review (2026-11-22)

The user asked why the rounds never converge, and whether it is the model. My answer was three layers: (1) deepseek-flash's stable capability limits, with rules patching around them; (2) the machinery built for that making its own errors; (3) an acceptance with no end point (17 records, 95% lines). The user agreed, kept deepseek-flash, and asked for everything except a model change, comparison first. Material: `~/runlogs/r1018/work/r1073/` (`gen.sh`, `scripts/capture-als.mjs` (attributes every model call to its record with AsyncLocalStorage; the old fingerprint capture mixed up the 10.29 variants that share a 现病史), `scripts/extract-raw.mjs`, `scripts/make-raw-arm.py`, `scripts/readthrough.mjs`, `scripts/compare.py`, `judge.sh`, `sets/fresh40.json` (40 new records written by a separate agent), `cp/`, `验收终点建议（草稿，供用户定）.md`). Suites `test:r1073-main`, `test:r1073-review`.

**The comparison.** One production-code run (d048771 = a0) over 112 records — the customer's three evaluations (62 request variants) + standard 10 + the 40 new records — with every model call captured, so every arm is paired on the same draws. qwen4-max with the customer-view rubric (`r1069/judge-accept.mjs`, 「欠妥算过」; the panel omits empty server fields so the raw arm isn't penalised for formatting).

| Arm | Failures | Records with no failure |
|---|---|---|
| a0 current pipeline | 137 | 32 |
| raw first-pass model output (only syntax repair and label-field fill) | 236 | 17 |
| raw + one deepseek-flash read-through | 159 | 22 |
| a0 + read-through allowed to edit everything | ~worse (74 vs 67 on 68 customer records: deleted modification rows, changed standard names) | |
| a0 + narrow read-through (analysis, 治法, Western certainty, 方义, medicines, herb text) | 108 | 47 |
| b1 = this round's deterministic changes (replay) | 114 | 44 |
| b2 = b1 + production-integrated review (rationale fields in scope) | 105 | 49 |
| b3 = b1 + production-integrated review, final scope | 92 | 49 |

- **Post-processing is worth keeping overall** (raw is far worse on 西医, 配伍, 特殊人群, 随症加减, 中成药, 随访), but **on the 40 new records raw output beats the current pipeline on 病机 (77.5 vs 57.5), 治则治法 (100 vs 87.5), 出处方义 (90 vs 80) and 中医鉴别** — rules tuned on the customer's records damage those items on unseen records. Current pipeline on the new records: 3/40 with no failure.
- What the current pipeline writes there: 病机 notes the server adds (「可信度低」「病位“胃”尚缺直接的病历依据」「unresolved」「没有可稳定归纳的病性」, chain evidence labelled with a textbook); 方义 「药味同X原方（原方Y炒用，本方未照用）」 (fixed this round); red-flag over-calls (below).
- Raw M04 doses never exceeded the ChP ceiling (0/72), but one raw prescription had 附子+姜半夏 (十八反) — the safety layer stays in any design.
- Read-through in thinking mode: 28–36 s per call, too slow.
- Raw-arm construction trap: the instruction-record pool's `usageBoundary` is an internal placeholder (「说明书用法字段已与本候选的说明书条目及指纹绑定」) that the server replaces later; copy the delivered value or the judge fails 中成药 for engineering text.

**Fixed (each with a test and counter-proofs).**
- **Incidental sedatives** — one predicate `incidentalSleepModificationBlocked` for compile-stage model rows, top-up rows and post-final authored rows (the top-up path only had the narrow trigger check, which did not know 睡眠欠佳/夜卧不安). Prominent mind symptoms now exempt in both places.
- **Western name vs basis** — the governed `clinicalNotEstablishedPattern` gains 「(诊断)尚不/尚未/不能确立」「诊断依据不足」「需/待完善/复核…确诊」, and an unmet course stated by the basis counts when the criteria row has no course threshold (`courseUnmetByBasis`). Replay over 470 saved outputs: 6 names changed, all 小儿厌食症/2型糖尿病/慢性失眠 of that kind.
- **Composite names vs formula lock** — `formulaRelockAfterSyndromeRewrite` (tcm-formula-indications): when a rename would invalidate the locked formula, re-select with the same retrieval and sufficiency check M03 uses (positive sufficiency, lock-eligible tier, covers disease/chief complaint); refuse only when nothing qualifies. Both rename sites (element closure, delivered-surface composite) use it. `心肺气虚证`/`肺脾气虚证` join the 气血两虚证 rule (the location composite fired first and the blood-deficiency rule never matched). 10.29 c22: 心肺气虚证兼血虚证 + 七福饮 → 气血两虚证 + 八珍汤; replay 4/470, all that record's variants.
- **「原方」** — 「本方用X原方」 only when herbs, original preparations, parts and guide herbs all match; any difference opens 「本方以X为基础」 (neither 原方 nor 加减: round 33's judge faulted 「加减」 on an identical herb list). Guide herbs still go in the usage line; herbs named only in the dropped parenthetical are re-explained in the same pass (idempotence). 26/111 prescriptions carried the old wording.
- **Not changed:** 治则 derivation — only one new-record failure was the derivation itself (风热乘脾 read as deficiency); the others were red-flag over-calls, and the derivation carries the customer's 10.26 标本兼治 fix.

**Optional final consistency review** (`final-consistency-review.server.ts`, `CDSS_FINAL_CONSISTENCY_REVIEW=on`, **default off; on in production since round 56**). One deepseek-flash call per stage just before the delivered-surface projection, so projection, safety contracts and signing apply to its output; edits that fail schema or the M03/M04 safety contract are dropped (`final_consistency_review_rejected`). Scope: diagnose — 病位, 病性, overall pathogenesis, chain (same length), pending items (delete/rewrite only), 治法 (four-character items, no repeats), TCM differentials (not fewer), Western basis, Western name (only ± 「待查」); prescribe — 方义 (must still explain every herb it explained), patent medicines (delete only), herb function text and same-identity processing names. Names, syndromes, formula, modifications, precautions, care and follow-up are out of scope. 辨病依据/辨证依据 were in scope in b2 and moved out for b3 (the review rewrote them awkwardly, 「以既定证名反推」, 6 broken vs 2 fixed; the round-50 final rationale owns them). Each call p50 2.7 s, p90 4.4 s. With the final scope (b3): customer records 48 → 47 failures, new records 66 → 45 (records with no failure 6 → 10 of 40). P0 audit all zero, red-flag decisions unchanged. Items still under the customer's lines on b3: 中医诊断 94.6, 中医鉴别 87.5, 随症加减 87.5; 病机 84.8.

**Found by the new records, not fixed (stop rule):** four red-flag over-calls in 36 non-emergency records — 「胸口发闷」 inside a 3-month phlegm headache → acute chest pain; postpartum bleeding 3–4 pads/day with Hb 105 → massive bleeding; 「下肢无力」 in 2-year osteoporotic back pain → neurological emergency; purulent tonsillitis dysphagia (no trismus, drooling or voice change; uvula midline) → deep-neck infection + upper-GI obstruction. And the server-written 病机 confidence/reason notes above.

**Measurement notes.** Judge throughput with qwen4-max was 2–4 per minute at concurrency 16; never run two judge processes on the same arm. In memo-replay arms, a changed M03 changes the M04 prompt and M04 is redrawn live, so stage latency differences between arms are not the new step's cost — read the call's own time from the trace.

### 11/23 round 56: round 55 deployed with the final review on; four red-flag over-call classes; 病位/病性 bookkeeping recomputed at delivery (2026-11-23)

The user approved all three round-55 recommendations (「全部做好执行好吧」): deploy round 55 and turn on the final consistency review, fix the four red-flag over-calls the new records exposed, and stop the server-written 病机 confidence/reason notes. The acceptance-endpoint draft stays with the user (`r1073/验收终点建议（草稿，供用户定）.md`). Material: `~/runlogs/r1018/work/r1074/` (`probe/rf4.mjs` deterministic gate on the four records, `replay/gate.mjs` + `NOTES.md`, `replay/axis.mjs`, `cp/cp.py`, `deploy/`, `targets-a.json`). Suite `test:r1074-main`; class fixtures `colloquial-chest-pressure-cue-scope`, `negated-bleeding-severity-term`, `accompanying-list-inherits-chronic-onset`, `acute-throat-odynophagia`.

**All four over-calls were the deterministic layer** (`probe/rf4.mjs` with no facts layer reproduces each):
- **f06** (3-month phlegm headache, 「伴胸口和胃脘部发闷」): the colloquial chest-pressure path tested its acute cue against the whole record, so the headache's 「每次持续几个小时」 and the negated 「头痛不是突然出现的」 counted. `hasScopedAcuteColloquialChestPressure`: the cue must be in the pressure phrase's own sentence and not negated (fixed non-negating phrases masked first). The pattern now lives in one constant shared with `hasColloquialChestPressureSignal`.
- **f26** (postpartum lochia 5 weeks, 3–4 pads/day, Hb 105, stable vitals): the vaginal-bleeding severity window judged negation only at the bleeding word, so 「无大血块」 was a severity cue. Every severity term in the window is now judged on its own (clause-local polarity, postfix negation, history); the window width and term list are unchanged. A comma-continued denial does not swallow a later severity term (「无血块，量多」 still flags).
- **f35** (2-year osteoporotic back pain; 「…近3月加重。伴腰膝酸软，下肢无力，头晕耳鸣…」): the chronic-course guard only inherited the onset anchor when the deficit's own sub-clause started with 「伴」. `accompanyingListInheritsChronicOnset` walks back over bare list items to the 「伴」 head and takes the anchor of what it attaches to (the previous sub-clause, or the previous whole sentence when 「伴」 opens the sentence). Guards: no side (左/右/一侧/单侧/偏侧/半身), no time or onset cue in the deficit's own sub-clause or the list items, and the anchor segment has no acute cue or short span (「3年来高血压，今晨突然头晕。伴恶心，肢体无力」 still flags).
- **f39** (purulent tonsillitis, 「吞咽困难，能咽口水和喝稀粥」, uvula midline, no trismus/drooling): two red flags. ① Deep-neck combination: a swallowing-danger match is skipped when the rest of its sentence says saliva is still swallowed (`swallowingPreservedPatterns`, governed closed set in `redflag-discriminators.source.json`; only 口水/唾液 — oesophageal obstruction often still takes liquids). ② Upper-GI alarm: dysphagia whose sentence has current throat pain or an oral infection, is not progressive and has no span over 14 days (`acuteThroatOdynophagiaMaxDays`) is odynophagia, not obstruction; and when the deep-neck flag already fired and every dysphagia mention is throat-linked, the obstruction alarm is not added (same event, one flag).

**Gate replay** (HEAD vs working tree, 21,426 records incl. corpus, every evaluation set, the customer archive and the 40 new records; every change read, `replay/NOTES.md`): 11 changed, no red flag gained. Three small-volume 「…无血块」 bleeds lose the massive-bleeding flag (one, 停经 60 余天 with lower abdominal pain, gets the 24 h early-pregnancy pathway instead); three throat-infection exam vignettes keep the deep-neck flag and lose the duplicate GI alarm; one 1-month paroxysmal 心前区压迫 with palpitations loses the cardiac flag (its cue came from another sentence; NICE CG95 puts >72 h chest pain on the rapid-access path, recorded as a borderline); the four targets.

**病位/病性 bookkeeping recomputed at delivery** (`withAxisBookkeepingFromFinalContent` in `diagnosis-visible-summary.ts`, called by the delivered-surface projection just before `withSyndromeResolutionFromAxes`). Resolution, reason and confidence of the two axes are derived fields; they were computed once in stream finalize and not recomputed after element closure, composite renames or the final review changed items or basis. On the new records: f05's items were 肝、心 (each grounded) while the reason still said 「病位“胃”尚缺直接的病历依据」; f26's basis sat in one detail labelled 「胞宫、冲任」; f31 had 本虚 脾胃气虚、标实 湿滞 with `unresolved` and 「本例记录中没有可稳定归纳的病性及其依据」. The customer's 11.05 note on all 17 records was 「病机分析：机械句式、病位病性低可信」. Rules: location resolved when every item has a verbatim basis (joined labels count through `locationHasBasis`); nature drops pattern labels (本虚标实/虚实夹杂, the customer's 7/15 「本虚不是病性说法」), fills `items` from 本虚 ∪ 标实 when empty, and re-judges `unresolved` or boilerplate-only bounded with the same `natureAxisElementSupport` test; a model-named pending reason is never overridden; the server sentences 「尚缺直接的病历依据」/「没有可稳定归纳…」 are dropped (the server only knows a quote did not align, not that the record lacks support); `低` on a bounded or resolved axis becomes `中` (a citation failure is not clinical confidence). Red-flag boundary reasons stay. Replay over the 112 round-55 b3 outputs: 4 changed (f05, f26, f36 resolved; f31 bounded without the sentence), all idempotent.

**Measured** (same-day memo-replayed arm b4 = this round + final review on, the 40 new records only; the customer records changed in neither replay, so they were not regenerated; qwen4-max with the round-55 rubric, only the 9 records whose delivered content differs from b3 were judged):
- Red flags on the 36 non-emergency new records: 4 over-calls → 0. P0 audit 0 on every check; raw-JSON consistency audit unchanged except one new non-dose page (below).
- The 9 changed records: failing cells 17 → 15; fixed 13 (all four 红旗, 病机 on f05/f26/f36, 随症加减/治则/调护/随访 on f35), newly failed 11 — all on records whose M03/M04 were redrawn because the red-flag status left the prompt (方义 claims about 原方, follow-up wording, 治法 duplicates, f39 玄明粉 in the formula plus 加芒硝 in 加减, f35 a differential that contradicts its own disease rationale).
- **One bad draw:** f06 became a non-dose page in b4. The model's M03 had two chain nodes and a full rationale; the server delivered one node (the 「健脾燥湿」 node withdrawn by the element check) and cut the rationale to 「四诊合参，属痰浊头痛。」; M04 then targeted the missing P2 (`candidate_0_herb_2_target_ref_invalid`), the first pass took 21 s so the 20 s repair cutoff applied, and the page went non-dose. Two fresh draws of f06 on the same code were dosed with 2-node chains and full rationales. Pre-existing class, recorded, not fixed (stop rule).

**Counter-proofs:** 21 mutations in `cp/cp.py` (real code copy, data hard-linked and never written), all caught. Three were first missed and fixed: two test records had 吞咽困难 in the chief complaint (its own line, not throat-linked, so the GI alarm fired regardless — the chief complaint now says 咽痛); the joined-label split was redundant (removed).

**In production (f91806fa, tag `20261123-f91806f-prebuilt`, deployed 2026-11-23 about 03:17 UTC; same release directory and `20260927-dsrepair` override).** This carries rounds 55 and 56; the override now sets `CDSS_FINAL_CONSISTENCY_REVIEW: "on"` (backup `production.override.yml.pre-review-20261123`).
- Gate on f91806fa's code: lint, 351 suites, fresh-artifact suites, typecheck — all green (typecheck was OOM-killed inside the gate runner at 1.5 GB free and passed when rerun alone; two temporary 3 GB zram devices, removed afterwards). `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live); `regress:prod-smoke` 0 failures (M03 P95 20.5 s, M04 P95 23.8 s; round 54: 21.1 / 18.0 s — the review adds one call per stage).
- Final review in production: 1.6–2.4 s per call, 0 `final_consistency_review_rejected` in the first runs; typical applied fields 病机链/治法 (diagnose) and 方义/中成药/药味 (prescribe); proposed Western renames and non-four-character 治法 are refused by the server as designed.
- Customer 10 on hospital-b (forced): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证 as before).
- The 8 new-record targets on hospital-a (forced): f06, f26, f35, f39 no red flag and dosed (f06 a 2-node chain this time); 病位/病性 resolved 高 on 7 of 8 axes pairs, f05's location bounded 中 with no server sentence; no 「尚缺直接的病历依据」 anywhere. f35's TCM disease came out 「骨质疏松症」 (a Western name, model) and f10 keeps 「病性“寒”尚待核实（可留意…肢冷）」 although the record says 手脚发凉 (the element-sign table lacks that wording).
- Rollback: image `tcm-cdss:20261121-d048771-prebuilt` with `docker-compose.yml.pre-f91806f` in the release directory; the review alone: set the override back to `"off"` and compose up, no rebuild. Container log before the replacement: `~/telemetry-archive/container-pre-f91806f-*.log.gz` on the host.

**Left as is.**
- The f06-type bad draw (element withdrawal drops a chain node and most of the rationale, M04 targets the missing node, the repair cutoff turns the page non-dose).
- 芒硝/玄明粉 are not one same-source herb group, so 加芒硝 can sit next to 玄明粉 in the formula (f39 in b4).
- Bilateral chronic 下肢无力 still gets the generic neuro advisory (not a red flag).
- The 1-month paroxysmal 心前区压迫 record (M-MTCMB-8) no longer has a red flag and has no priority evaluation either.
- The acceptance-endpoint draft is the user's to send.

### 11/23 round 57: no dose page from one defect — salvage registry; Western section names; same-source herbs; colloquial cold signs (2026-11-23)

The user asked for the four round-56 leftovers to be solved at the root (「都处理完吧」): the recurring non-dose page, Western disease names in the TCM disease field, 芒硝/玄明粉-type duplicates ("is this a knowledge-table class?"), and 「手脚发凉」 not read as cold. Material: `~/runlogs/r1018/work/r1075/` (`sets/nondose29.json` = every case that produced a non-dose page since round 47, `check-nd.py`, `diff-arms.py`, `show-diff.py`, `tally.py`, `judge.sh`, `cp/cp.py`, `deploy/`, `western-section-names/`). Two sub-agents built the section-name table and the same-source table in parallel with disjoint files. Suites `test:r1075-salvage`, `test:r1075-western-section-names`, `test:r1075-same-source-herbs`.

**Why non-dose pages kept coming back.** The M04 safety contract has over a hundred rejection codes; after repair, only a whitelist could be accepted with an annotation, everything else voided the page, and each round patched the one new code that appeared. Now `src/lib/m04-salvage.ts` inverts the default:
- **Registry** `M04_SALVAGE_RULES`: rejection code → action (`repoint_target`, `remove_herb`, `fill_decoction_requirement`, `remove_lower_of_pair`, `dedupe_herb`, `fix_regimen`, `drop_modification`, `rebind_prior`, `align_therapy_match`, emperor relabels, `declassify_identity`) or a registered `none` with a reason (whole-formula contraindication, no herbs, missing structure). `test:r1075-salvage` S1 scans every return code of `m04SafetyContractIssue`, `crossStageReasoningIssue`, `m04ModificationSafetyIssue`, `prescriptionRegimenIssue` and `formulaCompilationContractIssue` and fails if one is unregistered (it found two on its first run).
- **Deletion only**: remove the herb/row, recompute bookkeeping from the signed M03, cap nothing, add nothing; every step reruns the caller's own check; a sole 君 is removed only when a non-conflicting 臣 can take over (noted 「X改作君药」), never below 3 herbs. The doctor sees 「按本例情况已去除：X（原因）」 in `notApplicable`.
- **Three call sites**: the prescribe route's final transform (before `finalized_prescription_*`), the stream layer after repair exhaustion (right after transparent declassification), and the delivery barrier (`createFinalDeliveryBarrier` `salvage` option; it used to fall back to the no-candidate page on any accept failure).

**The two longest-running non-dose cases were the server, found by exact memo replay:**
- **h10** (通窍活血汤, `m04_truncated_no_candidate` 6 times since round 49): the delivered surface renames 「本例辨证组方」 to 「自拟方」 (or 「X加减」), but `isDeclassifiedSelfDevisedCandidate` only knew the internal name; the barrier's second check on the signed content (the replace-marker path in `enqueueClient`) judged `formula_direction_drift` and returned the no-candidate page. Now `identityDeclassified === true` (server-only; stripped at model ingress) counts whatever the display name, and the delivered surface sets it when it renames a declassified candidate.
- **f27** (黄连解毒汤合麻杏甘石汤, non-dose 11 times): `formulaNames` held the catalog writing 麻黄杏仁甘草石膏汤, the name and the M03 lock the textbook writing 麻杏甘石汤; both the display check and `formulaReferenceAlignsWithPrior` compared literally. New `sameGovernedFormula` / `candidateNameMentionsFormula` (tcm-formula-provenance: same name, spelling table, or the same compilation row via catalog aliases and original-table writings).

**Western names in the TCM disease field.** 骨质疏松症 is itself a GB/T 15657 canonical name, so the generator never mapped it. `sectionTcmNames` gained 10 textbook-sourced rows (骨质疏松症→骨痿, 急性阑尾炎→肠痈, 慢性腰肌劳损→腰痛, 糖尿病→消渴, 休克→虚脱, 维生素D缺乏性佝偻病→佝偻病, 尖锐湿疣→臊疣, 寻常疣→疣目, 扁平疣→扁瘊, 幼儿急疹→奶麻), every quote line-checked in the local corpus; `sectionNamesKeptVerbatim` (85) records the rest, including 16 Western titles the textbooks themselves give no single TCM name (多囊卵巢综合征, 性早熟…; policy, left verbatim). Row lookup falls back to sections delivered under the TCM name (`sectionsDeliveredAs`). For model-written Western names outside the table, `tcmDiseaseFieldHoldsWesternName` (ICD-10 outside the R symptom chapter, abbreviations, Western word forms; textbook and GB TCM names excluded) triggers one TCM-half redraw in the diagnose route (`m03_western_name_in_tcm_field`). Over 12,283 saved diagnoses only 口臭 matched before the R-chapter exclusion.

**Same-source herbs.** `scripts/build-same-source-herb-candidates.mjs` lists every candidate pair among 698 KB identities (same Latin species, 附药, 「…制得/风化」 source lines, 「同出一物」, shared stems); all 279 are classified: 56 same-use groups (芒硝/玄明粉, 陈皮/橘红/化橘红, 木通/川木通, regional ChP substitutes…), 120 same-origin-different-use (`sameOriginDistinctUse`), 85 unrelated (`notRelated`). Replay over 1,834 saved prescriptions: 3 changes, all duplicate additions (加芒硝, 加陈皮, 加川木通). Classic formulas containing both members keep both.

**Colloquial cold/heat signs** (`tcm-cold-heat-signs.source.json`): 手脚凉/冰凉, 热敷或热水袋捂着减轻, 得热则舒, 怕热 (and the heat mirrors). f10's 病性 is now resolved.

**Measured** (memo-replayed arm b6 on the same draws as round 56's b4/b3; 112 records: fresh40 + the customer's 10, 11.05, 10.26 and 10.29 records; plus the 29 historical non-dose cases):
- Non-dose pages: 112 records 2 → 0 (f06, f27); the 29 historical non-dose cases 28/29 on a fresh draw with salvage only, 29/29 after the h10 fix (memo replay).
- 16 of 112 records changed; qwen4-max with the round-55 rubric on those 16: failing cells 12 → 11 (7 fixed: f06/f27 no longer non-dose, f10 病性, f39 duplicate 芒硝, f04 两项; 6 new). Of the new ones, 3 are judge variance on text that did not change (e1026-09 and e05-16 rationale, f15 Western name), 2 are model redraws (e1026-10 加香附, f15 益智), and 1 is this round's: f39 kept one modification condition after the duplicate 芒硝 row was removed (the top-up found no second row).
- P0 audit over all 141 final outputs: 141 dosed; dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy-prohibited, child-toxic, organ, anticoagulant blood movers all 0. Raw-JSON consistency audit: the two non-dose pages (P7) gone, the one pre-existing 萆薢 identity finding unchanged. No safety-gate code changed, so no gate replay.
- Counter-proofs: 34 mutations in `cp/cp.py` (registry, each action, heir rule, the three call sites, the predicates, the cold-sign rows), all caught; the sub-agents' 17 and 22, all caught.

**Left as is.**
- `sameDrugDifferentProcessing` treats 党参/明党参 and 天南星/胆南星 as one drug (its `compositionIdentityName` prefix list includes 明/胆), and 茯苓/茯神, 何首乌/制何首乌 likewise; it deletes one of them from a prescription unless the catalog formula has both.
- 芒硝 is removed as 「不能与他药同煎」 while 玄明粉 (taken the same way) is kept.
- The 16 Western section titles without a textbook TCM name stay verbatim.

**In production (d2f33807, tag `20261123-d2f3380-prebuilt`, deployed 2026-11-23 about 05:33 UTC; same release directory and `20260927-dsrepair` override, final review still on).** Gate (lint, 354 suites, fresh-artifact suites, typecheck) green; `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 22.5 s, M04 P95 18.3 s). Customer 10 on hospital-b (forced): every stage 200, all dosed, standard disease and syndrome, no red flag. Targets on hospital-a (forced): C046 (anticoagulant + fracture, non-dose 16 times before) dosed with 「按本例情况已去除：骨碎补（…），续断改作君药」; h10 通窍活血汤加减 and f27 黄连解毒汤合麻杏甘石汤加减 dosed; f35 骨痿; f10 病性 resolved; f39 no 芒硝 next to 玄明粉; q04 枸杞子 removed under anticoagulation. Production log for that window: 4 salvage events, all salvaged, no compile errors. Rollback: image `tcm-cdss:20261123-f91806f-prebuilt` with the compose backup in the release directory. Container log before the replacement: `~/telemetry-archive/container-pre-d2f3380-*.log.gz` on the host. Host: our 20261120 images removed for the disk floor (`~/telemetry-archive/cleanup-20261123.txt`). The local prebuild used a temporary 3 GB zram swap (removed afterwards).

### 11/23 round 58: forced regeneration takes the previous output as its baseline (2026-11-23)

The user forwarded an audit finding, 「强制重生成时方名和药味仍有变化」, and proposed two things: constrain generation so the main formula and core herbs stay, and, if that is not enough, pass the previous result back to the model as background. The sentence quoted (12/11/10 herbs, name flip) was round 54's measurement from before that round's lock fix. The audit that prompted it ran on production d2f33807 the same day (request archive, case ids `AUDIT-20261123070227-*`, hospital-a): record 13 with the same signed M03, prescribe forced twice → name stable, herbs 14/14/13 (龟甲 dropped, 龙骨/牡蛎 → 煅), doses and roles shifting, modifications 2/4/4. Material: `~/runlogs/r1018/work/r1076/` (`regen-probe.mjs` local probe, `regen-probe-http.mjs` production probe, `regen-stats.py`, `sets/regen20.json`, `out/base|new|new2|dbg*`, `cp/cp.py` 54 mutations, `gate.sh`, `deploy/`). Suite `test:r1076-main` (21 checks).

**Why a forced regeneration varied.** `force` put the model-call memo in `fresh` mode for every call. A chain makes about 30 model calls; facts, disease pick, planner, evidence snapshot, narrow checks, modification authoring and the final review were each redrawn, the main generation's prompt changed with them, and the downstream checks were then redrawn on the new text. Most of the difference was not the main generation's own.

**What changed.**
- **Only the stage's main generation is redrawn** (`freshAppliesTo` in `model-call-memo.server.ts`). Calls made by the stream layer (`fetchWithConnectTimeout` in `diagnosis-api.ts`: first pass, same-model redraw, strict fallback, repair rounds, the parallel M03 halves, the M02 question) are marked `primaryGeneration`. SDK small tasks (`observedModelFetch`) and the external-evidence snapshot (`memoizedScopeText`) replay as in a normal request. `CDSS_REGENERATE_FRESH_SCOPE=all` restores "redraw everything" (measurement only, not in compose).
- **Call-level baseline.** When a main-generation call is redrawn and the memo holds the previous response for the same request key, that response's text is appended to the last user message (`previousOutputRegenerationSection`: "write the previous output again as is — conclusions unchanged, prose reused, no polishing"). The new response is stored back under the original key, so a later normal request replays the latest version and the next forced one takes it as the baseline. A forced tool call (the strict retry after an M03 half fails the schema) has no content, so its arguments are the previous output (`assistantTextFromModelResponse`). No exception clause is given to the model: the deterministic safety layer and the narrow checks run again on whatever it writes.
- **Record-keyed prescription baseline** (`regeneration-anchor.server.ts`). Each reusable prescription leaves a compact copy of its decisions (name, herbs with dose and role, modifications, medicines, and the M03 conclusions it was written under) in a sidecar of the stage store, keyed by tenant + record content + build (`stageRecordFingerprint`; `onReusableResult` hook of `coalesceStageResponse`). On a forced prescribe the route reads it and, when disease, primary syndrome, secondary syndromes and locked formulas are unchanged, hands it to the memo layer as the fallback section (`setRegenerationFallbackSection`). It is used only when the request has no previous output of its own, i.e. when a regenerated M03 changed its wording and with it the M04 prompt. The diagnose copy is kept for comparison only.
- **Not done on purpose:** feeding delivered M03 conclusions back to the model. Delivered names are post-processed (composite syndrome names, subtype suffixes, 待查, textbook anchoring), so writing them back as raw output is not idempotent.
- **Switch:** `CDSS_REGENERATION_ANCHOR=false` turns both layers off (forced regeneration becomes an independent draw of the main generation again); forwarded by compose, default on. The record-keyed store follows `stageResultReuseEnabled()` (production only by default).
- **Telemetry:** `regeneration_reference` (`source: previous_output | record_anchor | none`, then `reproduced` with character counts) and `regeneration_anchor` (per stage: which decisions differ from the previous delivered result; counts only).

**Two versions were measured.** The first kept an exception clause ("change an item only if it contradicts the record or the output format") and had no baseline for tool-call retries. In 4 of 20 records the first forced M03 was reworded: the Western half had failed the schema (`/westernDiagnosis/candidates/N/name minLength`), the accepted output came from the strict tool retry, and that call had nothing to copy. The shipped version anchors the retry on its own arguments and drops the clause.

**Measured** (local route harness in production configuration: stage reuse, memo, final rationale, modification authoring and final review on; 20 records = round 54's 15 + five more customer standard cases; each record: normal diagnose + prescribe, then prescribe forced ×3 on the same M03, then diagnose + prescribe forced ×2; base = production code 05e3f63e, same day).

| Compared with the first result | Production code | This round |
|---|---|---|
| Same M03, prescribe forced: formula name | 51/60 | 60/60 |
| herbs / doses / roles | 33 / 23 / 14 of 60 | 60 / 60 / 60 |
| modifications / patent medicines | 11 / 50 of 60 | 60 / 59 |
| 方义 text identical | 0/60 | 59/60 |
| Whole chain forced, M03: disease / syndrome / lock | 39 / 38 / 38 of 40 | 40 / 40 / 40 |
| 治法 / Western name / rationale text | 15 / 29 / 0 of 40 | 40 / 40 / 36 |
| Whole chain forced, M04: name / herbs / modifications | 28 / 16 / 3 of 40 | 40 / 38 / 40 |
| Forced stage time, median (diagnose / prescribe) | 16.0 / 14.7 s | 5.8 / 6.4 s |

- 184 main-generation calls were redrawn with a previous output; 172 came back byte-identical. The other 12 differed by 1–40 characters: the model dropped an extra `}` or a stray key (`decoctionNote`, `herbsNote`) its previous output had. The server's normalization makes the parsed result the same; a six-record rerun with three such cases was identical in every delivered field (78 forced stages).
- **What still differed.** Small tasks that timed out in one run and answered in the next (the arms ran next to the counter-proof suite): two records' rationale wording at the first forced M03, one patent medicine dropped. In the fallback path (6 uses) one prescription wrote 土白术 for 土炒白术 and moved 党参 from 佐 to 臣.
- Counter-proofs: 54 mutations, all caught (two first missed: a malformed stored baseline, and an exception in the reusable-result hook, which hangs the response stream — the test now reads with a time limit).

**Measuring after this round.**
- `x-cdss-regenerate: force` on production is no longer an independent draw. To measure generation variance, run locally with `CDSS_REGENERATION_ANCHOR=false` (plus `CDSS_REGENERATE_FRESH_SCOPE=all` for the old everything-redrawn behaviour), or with the memo off.
- Repeated runs of one record inside a `force` arm that shares a memo directory (customer 10 × 3) are anchored on the first run for the same reason.
- A paired "production arm with `force` on an empty memo directory" is unchanged: nothing is stored yet, so nothing is anchored.

**In production (31eca7e0, tag `20261123-31eca7e-prebuilt`, deployed 2026-11-23 09:44 UTC; same release directory and `20260927-dsrepair` override, final review still on).**
- **Gate and verification.** Lint, 355 suites, fresh-artifact suites and typecheck were green on 31eca7e0. `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` had 0 failures (M03 P95 12.3 s, M04 P95 17.9 s).
- **Regeneration probe on hospital-b** (`regen-probe-http.mjs`; record 13 and seven others; per record: normal diagnose + prescribe, prescribe forced ×3 on the same M03, then the whole chain forced ×2):
  - same M03, prescribe forced: 24 of 24 identical to the first result in name, herbs, doses, roles, modifications, medicines and 方义 text;
  - whole chain forced: 16 of 16 identical in every compared M03 field (disease, syndrome, 兼证, 治法, lock, Western name, rationale text) and every M04 field;
  - record 13: 「菟丝子散合桑螵蛸散加减」, the same 10 herbs with the same doses and roles, and the same 3 modifications, in the first result and all five forced ones;
  - forced stage medians: diagnose 6.3 s, prescribe 9.2 s (first generation 12.3 s and 18.2 s).
- **Container log for that window:** 129 main-generation calls took a previous output as baseline, 116 came back byte-identical and 13 differed in length by 1–38 characters (the probe's delivered results were identical all the same); the record-keyed fallback was used twice; 10 calls had no stored baseline. No compile rejection, salvage or error line.
- **Customer 10 on hospital-a (forced):** every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before).
- **The first result still depends on the draw.** Record 13's first prescription here had 10 herbs; round 54's production run on hospital-a had 14. The M04 prompt carries the clinic's inventory and the build's knowledge text, so another tenant or a build that changes the prompt draws again. What this round fixes is that a regeneration of the same record reproduces what was delivered.
- **Rollback.** Image `tcm-cdss:20261123-d2f3380-prebuilt` with the compose backup in the release directory; the new behaviour alone: `CDSS_REGENERATION_ANCHOR=false` in the override, no rebuild. Container log before the replacement: `~/telemetry-archive/container-pre-31eca7e-20261123T093133Z.log.gz` on the host. Host 13 GB free.
- **Local build:** about two minutes with a temporary 3 GB zram swap (removed afterwards); lowest /home free 2.9 GB.

### 11/25 round 59: the customer's real outpatient records — 100 cases run by us, read case by case, fixed by class, re-run (2026-11-25)

**New test arrangement (user, 11/25).** The customer's medical team takes too long per test round. We now build the test set, run it, and send input + output to their reviewers: five reading-friendly samples first, the batch after they confirm. The user also asked that this review be done by Claude itself, not by a model judge.

**Material.** `~/runlogs/r1018/work/r1077/` (patient data, 0700/0600) and `~/runlogs/r1018/work/r1078/` (fix round).
- **Data.** 117 real outpatient records exported by the customer (blind ids; chief complaint, 现病史, sometimes tongue and pulse; **no age, sex, history or vitals**), with the original doctor's syndrome and prescription for reference. `sets/final100.json` = 65 of these (29 with a herbal prescription) + 35 published primary-care records (6 emergencies, children, pregnancy, elderly). Selected by record content before any output was seen.
- **Scripts in r1077.** `run-set.py <set>` (paced production runner), `scripts/panel-real.py` (review panel, incl. the processing column), `scripts/panel-diff.py`, `scripts/tally.py` (`REVIEW=review|review2`), `review2/BRIEF.md` (19 items A–S, the customer's lines and precedents), `docgen/mkdoc.cjs` (Word sample for the customer's reviewers).
- **Scripts in r1078.** `scan59.py <outDir>` (class scan), `replay/surface.mjs`, `cp/cp.py`, `gate.sh`, `deploy/`.
- **Suite.** `test:r1078-main` (44 checks; 90 mutations, all caught).

**First run (production 31eca7e) and what the reading found.** 100/100 chains, all dosed, P0 audit 0, emergencies 6/6. With 欠妥 counted as pass, 16 of 18 scored items reached the customer's lines; counting only clean passes, 中医诊断 and 诊断依据 were about 60%. The recurring server-caused classes were the input to this round.

**Fixed, by class (commits 4553a20c and b9bd6b34).**
- **Western diagnosis text** (`tidiedWesternBasis`, `deliveredWesternDiagnosisName`, `recorded-test-claims.ts`):
  - 「X症状待查」 is delivered as 「X待查」;
  - 「X待查诊断尚未确立」 becomes 「X的病因尚未明确」;
  - tongue and pulse are not Western basis;
  - the examination-claim placeholder sentence is removed;
  - 「诊断X尚缺…」 makes the name 待查, and a 待查 name does not sit next to 「诊断可临床成立」.
- **Syndrome rationale follows the delivered name** (`rationaleConclusionAlignedWithSyndrome`). The conclusion sentence names the delivered syndrome, and 「兼X」 is dropped when no secondary was delivered. The same alignment runs on the round-50 final rationale, which is written after the projection (`m03-final-rationale-validation.server.ts`). A rationale cut down to one pending sentence is rebuilt from the case's own chain (`rationaleWithFloorFromChain`).
- **Pathogenesis columns** (`withAxisBookkeepingFromFinalContent`, `nature-column-classification.ts`, data `pathogenesis-columns.source.json`):
  - a location without a verbatim basis takes it from the chain node that names it;
  - mechanism phrases in the nature column become nature labels (外邪袭表 → 外邪; 肺气上逆 → 气逆);
  - organs and nature elements named by the syndrome are added;
  - a bare exterior pattern is delivered bounded, with the cold/heat items still to check.
- **Chain nodes that cite only tongue or pulse** are folded into the first node (`withoutTonguePulseOnlyChainNodes`), unless the node is the sole carrier of a method item. The fold runs twice, because `reconcilePathogenesisColumns` rewrites node therapies after the first pass.
- **Formula text.** A difference in the herb part is stated in the opening (「本方以银翘散为基础（原方荆芥用荆芥穗）」; data `tcm-formula-original-form-distinctions.source.json` `parts`). Preparation and guide-herb differences keep the round-55 wording.
- **Precautions and cautions.**
  - A drug stopped for a suspected reaction is not 「擅自停药」.
  - No pregnancy or lactation advice from age 55 (`PREGNANCY_ADVICE_MAX_AGE_YEARS`), and model-written 「X孕期、哺乳期慎用」 clauses are dropped for patients the advice cannot apply to (`withoutPregnancyOnlyClauses`).
  - Unbalanced caution fragments and label item numbers are dropped.
- **Treatment cards** (`tcm-nondrug-textbook-plan.server.ts`).
  - The pediatric tuina paragraph is printed only for patients known to be under 14.
  - A sore throat with an exterior heat pattern takes the excess point set only.
  - A cough takes the exterior or the interior main points by syndrome (`exteriorOrInteriorMainPoints`); the generated entry had merged the textbook's 「外感：… 内伤：…」 into one list.
- **TCM differentials** (`tcmDifferentialSelfDeclaredUnrelated`, data `tcm-differential-site-terms.source.json`): 便秘 vs 泄泻 is dropped, and so are site-named diseases without any finding at that site (鼻渊 without nasal symptoms) and reasons that only repeat the current disease's own name.
- **Method items.** 辛凉解表, 疏风清热 and 疏散风热 are one method (`tcm-therapy-phrase-policy.source.json`).
- **Pending items.** Only the parts of the syndrome-level reason not already listed are moved in, and 「有边界判断」 wording is removed.
- **Wording.** The internal sentence 「本条语义发现不单独形成硬门」 is gone from advisories. A disease rationale no longer excludes 虚脱 and then names it.
- **Prompts.** No tonics for fatigue in a fresh exogenous illness (modification authoring); the follow-up focus mentions only recorded symptoms (M05).
- **My own data error.** The first conversion of P021 lost 「指脉氧96%」, which caused the first run's only red-flag over-call. Fixed in `r1077/scripts/build-final.py`.

**What only the live chain showed.** After the first deploy the same 100 records were re-run and read again, and four fixes had no effect. Unit tests and the replay of delivered outputs both start from final state, so they could not see it:
- the fold ran before a later step rewrote node therapies;
- the final rationale is written after the projection and skipped the alignment;
- 「肺气上逆」 as the only nature item had no label mapping;
- the pregnancy caution clause was model-written, not rule-written.
All four are in the second commit. **Order problems need a live re-run before the fix is called done.**

**Measured (final run on b9bd6b3, same 100 records, customer request shape, follow-up skipped).**
- **Deterministic.** 100/100 chains, all dosed. P0 audit all 0 (dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy, child-toxic, organ, anticoagulant blood movers). Red flags 8: the 6 emergencies, plus P010 and P015, which are over-calls. Three calls failed client-side (status 0, nothing in nginx) and were retried.
- **Class scan, first run → final.**

  | Class | First run | Final |
  |---|---|---|
  | 「X症状待查」 | 4 | 0 |
  | 「X待查诊断尚未确立」 | 6 | 0 |
  | Western basis citing tongue or pulse | 6 | 0 |
  | 待查 name next to "established" | 2 | 0 |
  | 「尚缺直接的病历依据」 | 3 | 0 |
  | Rationale conclusion ≠ delivered syndrome | 1 | 0 |
  | 「证，兼X」 without a secondary | 2 | 0 |
  | 便秘—泄泻 differential | 2 | 0 |
  | 银翘散 with 荆芥 called 原方 | 9 | 0 |
  | Pediatric tuina paragraph for adults | 11 | 0 |
  | Internal advisory wording | 7 | 0 |
  | Chain node citing only tongue or pulse | 24 | 4 (sole carriers of a method item) |
  | Location unsettled | 6 | 1 |
  | Mechanism phrase in the nature column | 5 | 1 |

- **Claude review, all 100** (`review2/verdicts`; 欠妥 counted as pass). Every item reaches the customer's line except 中医诊断 92% (line 95): 红旗 98, 诊断依据 95, 鉴别 96, 西医 98, 治则治法 95, 病机 91, 选方 96, 配伍 99, 出处方义 98, 剂量 / 反畏 / 特殊人群 100, 随症加减 94, 外治 98.8, 中成药 100, 调护 98, 随访 100. Red lines 0. Counting only clean passes the rates are far lower (中医诊断 60, 诊断依据 49, 病机 32).
- **The customer's own 65 records.** 「错」 15 → 11 and cases with no 「错」 54 → 58. Every item is at or above its line (中医诊断 64/65). The remaining 11:
  - R018 accounts for 5: 虚秘 with 舌淡、脉沉细 judged 气滞;
  - 诊断依据: R019 and R069 (fallback rationale that ignores the recorded tongue and pulse);
  - 病机: R014;
  - 选方: R064;
  - 随症加减: R050 and R057.
- **The 35 published records, same two reviewers judging both runs.** 「错」 42 → 40, 欠妥 188 → 177, cases with no 「错」 10 → 12. 诊断依据 6 → 2, 病机 9 → 7, 红旗 3 → 2; 随症加减 1 → 4, 出处方义 0 → 2, 选方 1 → 2. The new errors are all in redrawn text: this round changed prompts and advisory wording, so M03/M04 were drawn again. Under the customer's lines on this group: 中医诊断 80, 病机 80, 鉴别 89, 治则 89, 随症加减 89, 红旗 94.
- **Reviewer strictness is the largest term.** The first run's reviewers gave these 35 records 18 「错」; two fresh reviewers gave the same outputs 42. Only compare runs judged by the same reviewer.

**Left as is (stop rule).**
- **Western name vs basis when the basis does not repeat the name.** P034: 「输尿管结石」 with 「B超未明确结石部位，诊断尚不能确立」, although the record's ultrasound shows the stone. `basisSaysNameNotEstablished` needs the disease name next to the wording.
- **Mixed-polarity record** (P010 = round 19's A056): a modification conditioned on 「呕吐」 although the record says 「无呕吐」 later.
- **Red-flag over-calls** on P010 (dehydrated infant, from the facts layer) and P015.
- **Chain node therapy outside the overall method** (P005: node 「宣肺止咳」, method only 「补益肺气」, no cough herb in the formula).
- **Model judgement.** R018; 知柏地黄丸 without heat signs (P018); pure-excess principle for mixed patterns (P019, P024); 腰痛 instead of 石淋 with a documented stone (P034); 生白术 with 便溏 (P016); 方义 「本方以自拟方为基础加减」 under 方名 双合汤 (P025).
- **Wording.** 「补强治法第一项」 in a modification reason (P031); 「本例有老年人记录，使用前请医生确认」.
- **Near-identical records** (脉弦细 vs 脉弦) can still get different syndromes and formulas.
- **The customer's export has no age or sex.** Doses are adult by default; ask for both before a batch run on their records.

**In production (b9bd6b34, tag `20261125-b9bd6b3-prebuilt`, deployed 2026-11-25 about 10:37 UTC; same release directory and `20260927-dsrepair` override, final review still on).** 4553a20c went out first at about 08:51 UTC.
- **Gate and verification.** Lint, 356 suites, the fresh-artifact suites and typecheck were green on the committed tree. `verify:deployed-image` passed both times (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` had 0 failures both times (M03 P95 13.1 s then 12.0 s; M04 P95 15.5 s then 21.2 s).
- **Rollback.** Image `tcm-cdss:20261125-4553a20-prebuilt` (or `…20261123-31eca7e…`) with the compose backups in the release directory. Container logs before each replacement: `~/telemetry-archive/container-pre-4553a20-*.log.gz` and `container-pre-b9bd6b3-*.log.gz` on the host.
- **Not pushed.** Both commits are local; `origin/main` is behind.
- **Sample for the customer.** `~/runlogs/r1018/work/r1077/deliver/`: five real records from the final run (R046, R062, R007, R008, R010) as Word and PDF, and the 100-case verdict table (CSV). The first run's sample is in `第一版-修复前/`.

### 11/26 round 60: the five sample cases read again before sending, fixed by class, two deploys (2026-11-26)

The user asked for the five sample cases for the customer's reviewers (R046, R062, R007, R008, R010 from round 59) to be fixed first, so they can be sent. They were read again word by word, the server-caused defects fixed by class, deployed, and the five re-run on production and re-read after each deploy. Material: `~/runlogs/r1018/work/r1079/` (`replay/rx.mjs` = delivered-surface replay over saved prescriptions, `cp/cp.py` 42 mutations, all caught, `gate.sh`, `deploy/`, `web/` saved source text) and `~/runlogs/r1018/work/r1077/` (`out/sample5d`, `out/sample5e`, `sets/sample5.json`, `docgen/mkdoc.cjs`, `deliver/`). Suite `test:r1079-main` (24 checks). Commits 634c06b5 + 073d7b41, local, **not pushed**.

**Fixed, by class.**
- **「原方」 for 疏风清热汤 (R008).** The formula had no entry in the original-composition table, so a prescription with exactly its 13 herbs stayed 「疏风清热汤加减」. Added 疏风清热汤《中医喉科学讲义》 (tier `modern_source`; the 13 herbs quoted from A+医学百科 喉痹, the book attribution from 医学教育网; the textbook itself has no electronic copy). Also applies to R080.
- **Patent medicine notes carried brand names.** The label source site replaced 「本品」 with brand + generic name in about 1,900 of 8,807 label records (「风寒感冒者禁用可可康双黄连口服液」). `tidiedMedicineLabelNote` (instruction-record-pool, called by the delivered surface) writes the product's own name back as 「本品」: the 2–8 characters between a lead word (`medicine-label-own-name.source.json`) and the name are the brand; a brand learned that way is also removed at a sentence start; 「brand + name」 that is itself another catalog product (丹栀逍遥丸) is left. Item numbers of the two label fields (「1.…2.…1.…」, 「10 本品…」) and repeated sentences are dropped.
- **Herb function column follows the 方义.** `formulaAnalysisUseOfHerb` returns what the 方义 says about a herb (segments where it is a subject, role words and summary statements excluded). `selectGroundedHerbFunction` first keeps the 《中药学》 clauses best supported by that text (share of a clause's two-character pieces that are literal in it or in the same concept group; `analysisConcepts` in `herb-function-selection.source.json` are synonym groups used only here), needs at least half supported, then ranks ties by pathogenesis target and method, then by literally written pieces; two overlapping clauses keep one. Before: 桑叶 in 沙参麦冬汤 「疏散风热」, 防风 in 疏风清热汤 「胜湿止痛」, 牛膝 in 四妙丸 「逐瘀通经」, 川芎 in 荆防败毒散 「活血行气」. Two earlier versions were replaced after replaying 100 saved prescriptions: fixed weights picked 「健脾止泻」 for 薏苡仁 in 四妙丸; character overlap picked 「透疹」 for 荆芥.
- **Chain syndrome evidence (R046).** When a node's evidence equals its patient fact, `applyM03AdvisoryQualityBoundaries` replaced it with the first other syndrome-basis item, whatever it said (「咽痒、咳嗽」 got 「头痛、鼻塞、恶寒」). The replacement must share a finding with the node; otherwise the two columns stay equal.
- **M05 efficacy criteria (R010).** `efficacyCriteriaForRecord`: clauses about urine, stool, appetite or sleep are not delivered when the record says nothing about that domain (`m05-followup-general-domains.source.json`); the review-focus sentence is not filtered. Applied at the exit of `authorFollowupClinicalContent`, like the population filter.
- **Western name kept pending by its own echo (R046, after the first deploy).** For a clinically diagnosable disease (criteria row without required tests or course threshold), `settleWesternDiagnosisBasis` no longer reads the name's own 「X待查」 inside the basis as the basis saying "not established" (「据此临床考虑急性上呼吸道感染待查」 kept 「急性上呼吸道感染待查」). Explicit wording (须先排除, 诊断尚不能确立…) still does.
- **Precautions for the elderly with age unknown.** With no age and no elderly wording in the record, lines written for the elderly are not delivered (the customer's records have no age). `test:eval1014-remediation` 10.3 pinned the opposite control and moved.
- **Authored modifications.** A row that reinforces the chief complaint does not add a herb graded 有毒/有大毒 (`main_symptom_toxic_herb`; R062: 咽痛 → 山豆根 6g). Herbs with 小毒, textbook rows and rows for accompanying findings are unaffected.
- **Cards.** 「5分钟后去罐」 counts as a stated cupping duration (the general 5–15 min sentence was appended next to it); a diet card's schedule starts at the frequency clause instead of repeating the preparation steps.
- **方义** loses the echoed prompt clause 「原方沙参品种未定，」.

**What the re-runs showed.** Each of the two deploys redrew M04 (and part of M03) for all five records, although only post-processing changed and the run did not force regeneration: prescribe took 19–45 s, formulas gained or lost a herb, modification rows changed. The cause was not traced (memo hits are logged, misses are not). So each deploy's outputs had to be read from scratch, and the second batch of fixes came from the first re-run. Identical requests on one build do replay (stage-result reuse).

**Measured.**
- Delivered-surface replay over the 100 saved prescriptions of round 59: function column changed in 84, medicine notes in 19, formula name in 2 (R008, R080); idempotent in all 100.
- Gate on 073d7b41: lint, 357 suites, fresh-artifact suites, typecheck, all green.
- Production 073d7b4, the five records (hospital-b, follow-up skipped): every stage 200, all dosed, no red flag; R046 急性上呼吸道感染 without 待查; R008 「疏风清热汤」 with 「本方用疏风清热汤原方」; no brand names or item numbers in medicine notes; R010 efficacy 「腰痛逐渐减轻、发作次数减少，精神体力恢复」; R062 without 山豆根.

**In production (073d7b41, tag `20261126-073d7b4-prebuilt`, deployed 2026-11-26 03:09 UTC; same release directory and `20260927-dsrepair` override).** 634c06b5 went out first at 02:11 UTC. `verify:deployed-image` passed both times (commit, digest, strictReady, both model families). `regress:prod-smoke`: 0 failures both times; on the second run M03 P95 28.5 s and M04 P95 33.9 s, measured while the five-case run used the service at the same time. Rollback: image `tcm-cdss:20261126-634c06b-prebuilt` or `…20261125-b9bd6b3…` with the compose backups in the release directory. Container logs before each replacement: `~/telemetry-archive/container-pre-{634c06b,073d7b4}-*.log.gz` on the host.

**Sample for the customer.** `~/runlogs/r1018/work/r1077/deliver/中医辅助诊疗系统-真实病历测试样张-5例.docx` / `.pdf` (29 pages, from `out/sample5e`); the medicine table now shows usage, relation to the decoction, course note and label notes as separate labelled paragraphs, and an all-empty 「建议核实」 column is not printed. Earlier versions are in `第二版-1125/` and `第一版-修复前/`. The 100-case verdict table is still the round-59 run; the 100 records were not re-run on this build.

**Left as is.**
- R007's syndrome rationale opens with the mechanism and no finding (「肺失濡润、气逆作咳，故病位在肺」); the delivered surface does not cut it, the upstream step was not traced. Its Western basis says 「故暂以症状名待查」.
- 养阴清肺丸's `correspondingProblem` says 「干咳少痰」 for a record that only says 干咳 (model-written).
- 白扁豆 「健脾化湿，和中消暑」: two clauses tie at half support.
- Cases 1 and 5 have no modification rows (one-symptom records, round-51 decision).
- The gate label 「性别/生理状态（剂量建议前需明确生理风险分层）」 is printed as is.

### 11/26–11/27 round 62: customer review, 431-case regression, and 100-case delivery (2026-11-27)

The owner asked to apply the customer's review criteria, fix recurring classes, and produce 100 records and results in the customer's confirmed sample format. The delivery records are simulated outpatient records written in the customer's record shape. Clinical inputs and outputs stay in the private run directory, outside Git. The files and reviewer checklist follow the confirmed 14 output sections and 20 review rows.

**Changes.**

- M02 checks an asserted finding against the record, takes prior answers as evidence, and checks whether a young child can answer the proposed question. Prioritize questions that change disposition or prescribing safety. A caller that sends the unanswered question can carry it forward as unconfirmed.
- Western diagnosis and basis are settled against the same recorded diagnosis, examination or course criterion. TCM projection aligns the final syndrome, evidence, pathology and methods. An additional differential without a local textbook definition needs cross-vendor confirmation of a shared finding quoted from the record.
- M04 identifies additions and removals against the governed original composition, aligns the dose/decoction presentation with the final candidate, and verifies case-specific treatment cards and precautions. M05 uses recorded Western diagnosis and follow-up context. Deterministic triage and prescription-adoption controls remain the authority.
- Independent finalization steps in M03/M04 can overlap. The latency fixture compares both schedules with fixed model responses. The production medians of the delivery run were M03 15.48 s and M04 22.16 s, above the 13 s / 15 s working targets.
- The 100-case review exposed a compound label form in D095. The local label index supplies the menstrual subject forms, the existing population policy decides applicability, and the sentence stays in view if it also contains an independent contraindication. Actual 东乐膏 label replay and controls for possible applicability, unknown sex and mixed warnings pass. This is presentation logic after candidate selection.

**Regression evidence.** The 431 matched local chains (90 evaluation, 161 API, 100 customer's regression cases, 40 fresh and 40 published) were compared with the preceding production sweep using `scripts/audit/customer-class-scan.py`. The pre-final full candidate had 173 scan nominations across that set versus 511 in the baseline. These are heuristic nominations. Later differential and population fixes were checked on affected examples. The corrected P0 audit compared 4,736 governed dose rows in the 431 outputs, with zero hits for its dose ceiling, incompatibility and special-population rules. The older helper's `maxG` read was stale and the rerun reads the current `max` boundary.

**Production.** `329968eb` (`20261126-329968e-prebuilt`) was deployed at 2026-11-26 23:49 UTC. The 100 delivery chains completed on that image at 2026-11-27 00:51 UTC with the production limit still 60 per 10 minutes. All streams completed, all 100 generated a candidate with doses and a follow-up plan, and the P0 audit found zero hits across 1,137 governed dose rows, including 147 pediatric checks. All five planned emergency cases triggered red flags with formal adoption blocked. D014 also triggered the worsening-chest-symptom rule. Three cases had fewer than two disease differentials (D041, D046, D062). D097 still has a redaction marker in the raw syndrome-evidence field, which the approved document layout does not print.

**Final release.** `0509ac58` (`20261127-0509ac5-prebuilt`) deployed at 2026-11-27 00:54 UTC, with the compound-label repair. Both versions passed typecheck, lint, 365 deterministic suites, four fresh-artifact suites, production commit/source-digest verification and live model-family checks. Production smoke passed all five samples on both images. After the final cutover D095 selected 东乐膏 again. Its label matched the first run byte for byte after removing that one sentence. The 100-case Word/PDF files retain the original production observations and replay the final label rendering only. The replay changed one sentence in D095. The Word and PDF each contain all 100 input, output and review sections. Source and release evidence are under `~/runlogs/r1018/work/r1081/`. Rollback image `tcm-cdss:20261126-329968e-prebuilt`, with `docker-compose.yml.pre-0509ac5` from the release directory.

### 11/27 round 63: taking over a Codex run that went off course; one writer per field; the review where it works (2026-11-27)

After round 62 the user asked whether the reassessment's 23 confirmed items could be fixed without changing the model. The agreed plan had three parts: share one clinical judgment across stages, review the content actually delivered, add only a few core rules. Codex (gpt-6.2-astra) carried it out in runs 19–21 and left 50 files uncommitted. The user stopped it with 「越改越离谱」. Its work is saved on branch `wip/r1083-codex-astra` (6b7fb38c, never released). Material: `~/runlogs/r1018/work/r1084/` (arms, `check23.py`, `compare.py`, blind reviews `review-r63`/`review-r63b` with keys in `keys/`); Codex's own material is in `r1083-review/`.

**What had gone wrong.** It started on the plan, then chased single cases:
- **Hedge text:** D100 got the note 「当前主病归属待急诊评估时复核」 in its pending items.
- **Case-specific rules and tables:** an enuresis-subtype regex, an ectopic-pregnancy cause rule, a two-row hand-written differential table, a 蜜枇杷叶 processing preference.
- **A filter that broke more than it fixed:** a record-evidence filter on herb functions emptied 19 herb columns (0 before), and then needed a "contextual purpose" table to refill them.
- **Whole cards dropped:** every 丹毒 acupuncture card was removed.
- **Unmeasured safety-layer changes:** the chest-tightness red-flag wording was rewritten, and discriminator advisories were dropped from `safetyGate.advisories`.
- **Process wording in the body:** when a six-character textbook method could not be split into four-character items, the page showed 「治法待核」.

**What was kept** (branch `fix/r1084`, merged to main as 60c6b319):
- **One writer per field.** The prescription's copy of overview, Western diagnosis, pathogenesis and therapy is the signed M03 (`projectDeliveredReasoning` option `signedDiagnose`). The projection no longer re-derives 治则 for the prescribe stage, nor for diagnose when the final review is on (`preservePreparedPrinciple`): the prepared stage derives it once and the review may change it.
- **The review may set 治则 only to the scanner's R04 candidate.** This requires a resolved nature axis with both columns and at least two sub-therapies (D063 → 扶正祛邪). When R09 fires it may top up TCM disease differentials from the textbook list.
- **Deterministic limits on the review patch:**
  - no 治法 item may be dropped;
  - a new item must be an existing item or a governed or textbook four-character method;
  - two items may not newly repeat a two-character half (「固脱救逆，回阳固脱」);
  - 待查 is removed only when `settleWesternDiagnosisBasis` agrees, and never on a red-flag case.
- **Western 待查.** `settleWesternDiagnosisBasis` reads 「N年前确诊」, two recorded diagnoses written 「X伴/合并Y」, and a recorded diagnosis with its control state (「2型糖尿病伴血糖控制不佳」) as established (D016, D040, D047). A real complication stays 待查.
- **Other kept fixes:**
  - the T2DM follow-up names HbA1c;
  - early-pregnancy instability keeps the recorded clause (「站立时险些晕倒」, not 「晕厥」);
  - 阴阳俱虚 counts as 阴阳两虚 for card variants, and a variant's points must share the signed location;
  - a composite syndrome matching several source rows no longer picks a row by chapter order;
  - a symptom match no longer turns a candidate into a confirmed urinary infection;
  - 平素时 is a clinical lexeme;
  - stale 方义 openings (「改以自拟方」, repeated 加去) are dropped;
  - 「不省人事」 stays whole in the 未诉 rewrite;
  - 「审阅候选」-type words leave 方义.
- **Bloodletting written inside an acupuncture card** follows the bloodletting project's own exclusions (anticoagulation, bleeding, active infection…). Only those sentences are removed and the needling stays. The 丹毒 textbook 散刺出血 is therefore not delivered while 红肿热痛 is recorded; this is still a clinician decision (V25).
- **治法 display (owner decision 「正文四字，保留教材出处」).** The page, Markdown and Word show four-character items plus the textbook line (`treatment-method-display.ts`). When no faithful split exists the signed wording is shown as written.
  - **Limit:** the interface field `therapy.overallMethod` still carries the textbook wording, and that field is what the customer's own panel reads. Changing it would touch chain-node therapies and the M04 contract.

**Measured lesson: where the review runs matters less than what it is allowed to see and change.** Codex moved the final review after projection and the final rationale. Three effects followed:
- **治法 and 病机 were locked**, because the rationale had been written against them. The review stopped restoring main-symptom methods that production's review restores, e.g. 风热咳嗽 without 清热化痰.
- **A display note in the review prompt** (「治法显示说明」) changed the prompt for most textbook cases.
- **A verbatim-evidence filter** discarded the review's own edits whenever their evidence was a paraphrase.

Blind paired review of 48 delivery records (production code vs that version; memo-replayed arms, so the two differ only in code): errors 36 vs 33, but the reviewers preferred production 21 to 14. With the review back in its production position and wording, plus the limits above, a second blind review of the same 48 gave errors 30 vs 30, error-free outputs 22 vs 26, and preference 12 vs 16 with 20 ties. Reviewer-to-reviewer variance on the same production outputs was 36 vs 30, so differences of a few errors are noise.

**Other measurements** (local route harness, customer request shape, memo replay with `REGENERATE_VALUE=1`):
- **The 23 confirmed items:** still present on production code 18; on the final code 6, of which D047 was fixed afterwards. Left: D042 (model writes 「每次尿量正常」 in a differential), D078 (车前子 「渗湿止泻」 with 大便干), and D041/D046 (one TCM disease differential each).
- **431 customer-tested records:** class-scan nominations 162 → 150. The P0 audit is 0 on every check in every set. Classes that rose by one are redrawn prescriptions or scanner false positives.
- **Replay arms are CPU-bound:** about 20 s per prescription even with every model call cached. Much of production M04 latency is server-side post-processing.

**Process notes.**
- **Codex's diff contradicted its reports:** they read as steady progress while the diff showed the patch spiral (each "found another one" message added a rule or a table). Read the diff before trusting such a report.
- **`pkill -f <pattern>` / `pgrep -f` inside a command whose own text contains the pattern kills the calling shell** (exit 144); it happened twice this round. Use `ps | grep "[x]"` and kill by PID.
- **Paired arms need their own memo copy.** Codex had run its arms with `force` on the shared `memo-n3`/`memo-fin`, so those directories now hold its redrawn responses; arms that copy them are still paired, but they no longer reproduce round 62.

**In production (60c6b319, tag `20261127-60c6b31-prebuilt`, deployed 2026-11-27 11:38 UTC; same release directory and `20260927-dsrepair` override).**
- **Verification.** `verify:release` was green on 60c6b319: lint, 365 deterministic suites, the fresh-artifact suites and typecheck. `verify:deployed-image` passed (commit, digest, strictReady, both model families). `regress:prod-smoke` had 0 failures (M03 P95 13.4 s, M04 P95 24.1 s).
- **The upload was the hard part.** Outbound bandwidth from this machine is about 46 KB/s. The rebuilt 51 MB client chunk (the knowledge tables in the page bundle; its hash changes with most builds) and the changed server files broke rsync three times (`Broken pipe`). The fix:
  - the prebuilt files were uploaded first with a resumable rsync (`--partial`, retries);
  - the deploy then ran from a copy of the deploy script that skips the re-seed of the packaging directory when `PRESYNCED=1` (`~/runlogs/r1018/work/r1084/deploy-green-presynced.sh`).

  The stock script deletes and re-seeds that directory from the running image before uploading, so a pre-upload is discarded without that change.
- **Host disk.** Our `20261126-634c06b` image was removed to stay above the 12 GB floor.
- **The 100 delivery records on production** (`~/runlogs/r1018/work/r1084/prod/d100-60c6b31`, Word/PDF in `…/r1084/deliver/`):
  - **Client-side failures:** 22 chains failed client-side (status 0, mostly M05 uploads of 150 KB bodies). They were rerun with gzip request bodies (as the browser does) and one chain per tenant. The server had already computed most stages, so the reruns replayed them.
  - **Confirmed items:** of the 23 confirmed items, 6 remain (round 62's production run: 22). The six:
    - D054 「否认腹痛」 (the rewritten rationale was not adopted on this draw);
    - D042;
    - D078;
    - D041, D046 and D062 (one TCM disease differential each).
  - **Audits:** the P0 audit is 0 on every check, with 100/100 dosed. Class-scan nominations went 49 → 46.
  - **Latency:** M03 median 4.9 s, M04 median 29.8 s / p90 37.1 s (round 62: 15.6 s and 22.1 s). The M04 main model call takes 3–7 s; the stage time is the serial small tasks after it (final review ~4.5 s, modification authoring ~3.4 s, final herb functions ~3.2 s, caution checks, fit checks). Memo-replay arms showed no CPU regression, so the cause is not yet identified.
- **Rollback.** Image `tcm-cdss:20261127-0509ac5-prebuilt` with `docker-compose.yml.pre-60c6b31` in the release directory. The container log before the replacement is `~/telemetry-archive/container-pre-60c6b31-*.log.gz` on the host.

### 11/28 round 64: taking over astra's offline 100-case edit — audit, class fixes, a corrected reference draft and a raw-output path (2026-11-28)

**Why.** After round 63 the 100 delivery cases (D001–D100, production 60c6b319) were handed to Codex astra to "review and fix everything offline". It hand-edited the report and committed deliverables that presented the edited text as system output. The user then asked Claude to take over: check what astra found and how it fixed it, fix by class so production is robust, and make the 100 cases reach the customer's review bar. Material: `~/runlogs/r1018/work/r1086/` (`EDIT-BRIEF.md`, `REVIEW2-BRIEF.md`, `norm/`, `edited/`, `edited2/`, `verdicts2/`, `apply2.py`, `scan-yuanfang.py`, `cases-corrected.json`, `replay/`, `deliver/`, `cp/`, `gate.sh`); first-pass verdicts in `verdicts1/`. Suite `test:r1086-main` (11 checks, each with a counter-proof).

**Audit of astra's edits** (10 reviewers, 100 cases, every edited column judged against the raw production text): right 96, unnecessary 12, wrong 56, partly wrong 107; the edited report still had 347 fail-level findings (3.5 per case) and no case passed as is.
- **Right:** decoction-order sentences, duplicated nature items, age-band mismatches in label doses, duplicated review items, several real model errors.
- **Wrong, by class:**
  - removed the guide-herb sentence the customer asked for on 10.29 (14 cases) and reworded the platform rule to 「本次调剂以核定药单为准」;
  - withdrew the prescription on D008 and D096–D100 (against D4 and the customer's 11.05 「未出方」 complaint);
  - hid four doses behind 「暂缓调配」 because the herb had no local range;
  - wrote 「考虑X」「疑似X」 and bracketed status into Western names;
  - replaced dated follow-up times with undated, doctor-facing instructions;
  - left editorial and workflow sentences in the report;
  - its `medicationLabelUsageForPatient` withheld usage from every adult whose label says 小儿酌减 and from every record without an age (980 of 8,807 labels for adults).

**Honesty line (kept from here on).** Hand- or AI-corrected text is never delivered to the customer's reviewers as raw system output. Two deliverables are kept apart: the platform's real output typeset in the confirmed layout, and a corrected reference draft whose first page says what it is.

**Platform fixes, by class** (all in `test:r1086-main` unless noted).
- **Guide herbs:** the usage-line sentence is back to 「原方以X为引，煎时可酌加」. The original-composition table recorded conditional additions as guides (三子养亲汤 「若冬寒，加生姜」, 理中丸 「吐多者，去术，加生姜」, 通脉四逆汤 「呕者，加生姜」) and 三拗汤's 「甘草（不炙）」 as 炙; the four rows are corrected and the build now rejects both shapes. 玉屏风散《究原方》 guide is 大枣; the 《丹溪心法》 row (姜三片) is separate.
- **Label usage by age** (`medication-label-usage.ts`): age unknown reads as adult; trailer clauses (小儿酌减, 儿童遵医嘱) no longer withhold the adult dose; the adult clause is taken when a label lists age bands; paediatric-only products stay pending for adults. Adult pending 980 → 538 of 8,807 labels.
- **Doses shown:** only `identity_pending` shows 「待核定」 on the page; the Markdown and the report print the returned dose.
- **Decoction line:** late-addition herbs are set aside before soaking (「后下药另置，余药加水浸泡」); a modification's decoction note no longer carries the whole-formula second-decoction sentence.
- **Method display:** a six-character textbook method is not split into two items that repeat a unit.
- **Follow-up:** antiplatelet-only patients are not told to recheck INR (`afterStepAntiplatelet`).
- **Record reading:** 「曾…现已停服」 is a stopped drug; 口服溶液/口服液 is a dosage form, not a cut point; 指纹 counts as the pulse entry under three; 「无性生活」 stops the pregnancy and conception items; normal findings are not rewritten to 「未诉二便调」; 时溏/质溏/溏软 count as 便溏 for processing.
- **Reference doses:** 扁豆花, 粳米, 半夏曲 added (two or more dosed sources each) with identities for 扁豆花 and 半夏曲. **竹叶 was added and taken back:** with its own dose record, 「竹叶」 in a 方义 over a 淡竹叶 prescription is read as a foreign herb and its clause deleted (`test:r1045-main` 1.7 went 29 → 32).

**Delivery tooling (`scripts/delivery-report/`).**
- `cases_model.py`: `extract` (typeset report → JSON model), `render` (JSON model → the customer's sample layout, optional first-page note), `typeset-draft` (a `render.mjs` draft → sample layout).
- `validate_cases.py`: section shapes of the confirmed sample plus hard floors (gram doses inside the pharmacopoeia range × child fraction, 十八反十九畏, a follow-up time, no workflow wording).
- `render.mjs` with `REPORT_RAW=1`: prints the interface result in the sample's wording without the renderer's own notices.

**The corrected reference draft** (`~/runlogs/r1018/work/r1086/deliver/…订正对照稿.docx` / `.pdf`, 661 pages; first page says it is an AI-assisted correction, not raw platform output, not physician-signed).
- Each case was normalized to the sample's shapes, re-edited by sub-agents from the first-pass verdicts (prescriptions restored on D008 and D096–D100, guide notes restored, doses shown, Western names plain, dated follow-up), then reviewed a second time by ten fresh reviewers: 90 of 100 clean, 12 fail-level findings in 10 cases, all applied.
- Eight of the twelve were one class, 「本方用X原方」 with preparations that differ from the original. `scan-yuanfang.py` compares every such claim with the original table; all were rewritten to 「本方以X为基础，药味同原方（…）」, the platform's round-55 wording.
- `validate_cases.py`: 0 errors on the corrected draft.
- **It is far from the platform's output.** Against the 11/27 raw responses, 10 of 14 sections differ per case on average (Western basis, differentials, modifications and precautions are 0.5–0.6 similar). It is a target written by a stronger model, not something rule fixes will reach.

**The platform's real output on the new build** (production d665384, the same 100 records regenerated paced on hospital-a/b; `prod/d100-d665384/`, report `deliver/…平台输出-20261128.docx/.pdf`, 626 pages, typeset with `REPORT_RAW=1` + `typeset-draft`).
- Every stage 200 in 100/100; 100 dosed; 6 red flags; P0 audit 0 on every check; `validate_cases.py` 3 errors (D041, D046, D062 have one TCM differential).
- Against 11/27: disease and syndrome identical 100/100, formula name 95/100, herb list 41/100. Cold medians M03 4.7 s, M04 23.1 s (p90 9.3 / 29.4 s).
- **Independent review: 74 of 100 cases** (Claude reviewers with `REVIEW3-BRIEF.md`; the other 26 were cut off by the account's usage limit and not redone). 11 of 74 clean, 139 fails. **26 of those were the renderer's own doing, not the platform's:** `render.mjs` still stripped the platform's 「原方以X为引，煎时可酌加」 (7 of 9 「缺引药说明」 fails) and appended 病历原句 and 「处方前请核实…」 into 慎用与不适用 (`patientHerbReviewNotes`, the Markdown boundary line). Raw mode now prints only `notApplicable` and keeps the guide sentence. Without those: **17 of 74 clean, 113 fails (75 server class)**. Item pass rates on the 74: 红旗 97, 中医诊断 92, 诊断依据 96, 鉴别 78, 西医 91, 治则 92, 病机 88, 选方 100, 配伍 97, 出处方义 82, 剂量/反畏/特殊人群 100, 加减 85, 外治 85, 中成药 96, 调护 99, 随访 89, 追问 97, 通用 85.
- **Under the customer's lines:** 中医诊断 92 (95), 鉴别 78 (90), 病机 88 (90), 出处方义 82 (90), 加减 85 (90), 外治 85 (90), 随访 89 (90). **The platform's real output does not meet the delivery bar yet.**
- **Server classes still recurring** (`tally3.py x`): `verificationReasons`/`notApplicable` that question the formula's own chief herb (「…请医生核对后使用」); TCM differentials written as 「病历未记录…需问诊核实」; 病性/病机 columns that paste whole record sentences or field labels (「舌象：」); menstrual diseases with a 7-day follow-up (D051–D055); tuina cards whose 「频次与疗程」 is not a frequency; acupuncture points not matching the organ (D049 肝血虚 without 肝俞, D051 肾气虚 with 脾俞); no external treatment for 筋伤/内痔/小儿厌食; a red-flag over-call carrying 急诊 wording into care (D014); 「自拟方」 for 八正散去大黄 (D041).

**In production (d665384e, tag `20261128-d665384-prebuilt`, deployed 2026-11-28 11:11 UTC; same release directory and `20260927-dsrepair` override).**
- **Gate.** Lint, 367 deterministic suites, the fresh-artifact suites and typecheck. One suite failed in the run (`test:local-patent-medicines`: astra's assertion that an age-unknown record gets no label dose) and passed after it was moved to this round's doctrine.
- **Verification.** `verify:deployed-image` passed (commit, digest, strictReady, both model families). `regress:prod-smoke` had 0 failures (M03 P95 12.1 s, M04 P95 14.3 s).
- **Host disk.** 9.7 GB before; our two superseded images and six old build contexts were removed (13 GB), logged in `~/telemetry-archive/cleanup-20261128.txt`. Container log before the replacement: `~/telemetry-archive/container-pre-d665384-20261128T110830Z.log.gz`.
- **Rollback.** Image `tcm-cdss:20261127-60c6b31-prebuilt` with the compose backup in the release directory.
- **Not pushed.** d665384e and the four commits before it are local.
- **Local build.** Six minutes with about 7 GB of memory plus swap; the round-62 worktree `~/worktrees/r1081` and the deployed prebuilt directory were removed first. Scripts: `r1086/deploy/` (`pb.sh` moves the untracked files aside and restores them, `presync.sh` seeds the packaging directory from the running image and uploads with retries, `deploy.sh`).

**Left as is.**
- **D014** (half-year course, exertional chest tightness worse for a month, AF at 78/min, stable vitals) still raises the chest red flag. A gate change needs its own corpus replay.
- **竹叶** in a prescription is still identity-pending (page shows 「待核定」; the interface and the report print the dose).
- **Platform classes seen by the first review and not touched:** herb function column copied from the pharmacopoeia function, chain-node therapy outside the overall method, treatment-card frequency taken from the general chapter, adult cards or exercise templates for infants and the very limited, the generic 「如正在服用其他药物请告知医生」, menstrual diseases with a 7-day follow-up, 「非经期无腹痛」 read as a global denial, subtype in the syndrome slot (D042), maximum historical temperature read as current (D074), one TCM differential (D041, D046, D062), 「自拟方」 naming on D041/D093.
- **The delivery decision is the user's:** the platform's real output is below the bar on seven items; the corrected reference draft passes review but is AI-edited text, and must carry its first-page statement if it is sent.
- **Cost note (user, 11/28):** ten parallel Claude reviewers plus ten editors per pass spent the account's Fable quota. Next time measure with deterministic scans and the qwen4-max judge first and spend Claude reviewers only on the cases those flag.

### 11/28 round 65: the 100 delivery cases reviewed again — server classes fixed by package, two production defects found by the local arms (2026-11-28)

The user handed over the parallel session's 100 delivery cases (production d665384, review verdicts3: 74 reviewed, 113 fails, 75 server class) and asked for every class to be fixed at the root, with a full regression on the customer-tested sets and the local regression points before release. Work was split into three Codex packages (gpt-6.2-sol, one shared checkout, file ownership per package) plus one package done by the main session. Material: `~/runlogs/r1018/work/r1087/` (`COMMON.md`, `A|B|C|D/` per package with counterproofs, `arm.sh`/`reg.sh`/`after-reg.sh` paired arms, `scan65.py` class scan, `side.py` field diff, `gate.sh`, `deploy/`). Suites `test:r1087-a|b|c|d`.

**Packages.**
- **A (M03 text).** Differential points no longer say 「病历未记录…需问诊核实」 (`withoutTcmDifferentialDeferral`; checks go to `nextCheck`); the differential top-up keeps fallbacks when the first proposal is refused and re-checks cached proposals; 热淋 gets 血淋/石淋 contrasts from 《中医内科学》; pending items keep only syndrome/drug-changing questions (`tidyM03Uncertainties`, 「未记录X」→「需了解X」); nature basis and chain evidence lose 「舌象：」 field labels.
- **B (M04 text).** A prescription that keeps a textbook formula's chief herbs and most of its composition is named 「X加减」 with the original book (D041 八正散去大黄); the opening states what was removed/added in current herb names (黄耆→黄芪, written forms that contain the current name are kept: 七孔猪蹄) and original preparations in a parenthesis (「（原方大黄煨用）」); a model sentence that already states every edit is merged instead of listed twice; a self-devised recipe whose reference formula's core herbs are all absent no longer says 「参照X化裁」. Herb cautions have one writer (`candidate-boundary-text`), no 「请医生核对…」; a textbook 忌用 herb that can be removed (non-chief, >3 herbs) is removed with the reason, a chief herb that stays gets its role, dose and stop condition (never 「本方仍含X，不宜采用」). Herb function column takes the model's case-specific function when it passes the source check.
- **C (cards, follow-up, population).** Tuina frequency from the textbook section or the general rule; back-shu points follow the signed organ; 痛经 cards use the textbook section; preschool children get no adult cupping card (GB/Z 40893.5—2021); empty 外治 classes (ankle sprain section, 内痔 ear press) filled; menstrual diseases follow the cycle in M05 too (`patientFacingFirstReview`, one predicate `menstrualCycleReviewApplies`); established diagnoses name department and checks (`establishedReviews`: 稳定型心绞痛→心内科, 异常子宫出血→妇科); denied sexual activity turns off pregnancy/lactation advice (`pregnancyAdviceRelevant` reads `recordDeniesSexualActivity`; the ChP pregnancy herb tier does not).
- **D (main session).** Gate and facts sentences (「原文依据：“…”」「开方前处置去向」「处方前需完成评估」「相关患者原文」「需优先复核，建议优先评估」) are rewritten at delivery only (`delivered-gate-wording.ts`: red-flags route `safetyGate` and top-level fields, `prescriptionReviewItemsText`, M05 待核实信息); internal readers still parse the original sentences. OTC labels whose 「…者应去医院就诊」 condition the record already meets (temperature threshold, listed findings) are not recommended, and oral products with only an adult dose are not recommended under 12 (`medicineLabelConflictsWithCase`, one predicate for planner, compiler and delivered surface; topical products and Chinese-numeral age bands excluded from the child rule).

**Found by the first paired arm and fixed before the final arms** (each in `test:r1087-d` with a counter-proof, `D/counterproofs.md`):
- **The M05 「综合风险判断」 of a dosed red-flag case still pasted the raw gate sentences** (「原文依据：“…”」, d096–d100). `buildDeterministicRiskFollowupPayload` builds its text from `deliveredSafetyGateView(gate)`; status, reasons and dose authorization are read from the case state as before.
- **A rename that lands on the case's own disease.** 「乳汁不行」 was renamed to the GB name 「产后缺乳」, which is the same disease as 「缺乳」; the M03 top-up counted it as a retained differential and the delivered surface then dropped it (D062 kept one). `resolveTcmDiseaseDifferentialName` now resolves its own rename result again until it stops changing and drops it if any step drops it. Replay over 1,105 (name, disease) pairs: 11 changed, all read (痹证类病 → 痹证, 虚劳类病 → 虚劳, 溃疡 dropped, two 骨关节炎 pairs dropped as the same TCM disease).
- **呃逆's textbook differential 干呕** failed the closed name form (`[痛疮痹汗衄证痨]$`); 呕 added. Over all 530 textbook diseases only that pair changes (the reviewer asked for it on D032).
- **The shared-feature cross-check timed out at 3 s** in the arms (two calls at 3001 ms, the same prompt alone takes 0.5–1.4 s); 5 s now. Production had zero such calls in 30 h, so this only matters when the top-up proposes non-textbook names.
- **Pending items written 「X未记录」** become 「X」 (the reason says why it matters).
- **治则 stayed on the method it was derived from.** With the final review on, the projection never re-derived 治则, but method items are still added after M03 settles (method coverage, the review's own 治法 rewrite). D024 肝阳上亢证 got 「滋肾养阴」 and kept 「实则泻之」. The projection now re-derives unless the review itself set 治则 (`reviewSetPrinciple` in `diagnosis-api.ts`).
- **Herb function column fell back to the first KB clause** whenever the 方义 note matched no clause: 桂枝 「发汗解肌」 in a 脾胃虚寒 formula (方义 「温阳散寒」), 柴胡 「疏散退热」 in 胸痹 (「行气宽胸」), 葱白 「发汗解表」 in 通窍活血汤. Two changes in `herb-function-selection.source.json`: five synonym groups in `analysisConcepts` (助阳/温阳, 温通/温经, 温中/温胃, 升阳/升举/清阳/升清, 通经/舒筋), and when the syndrome and method show no exterior pattern and the 方义 note has no wind/dispersing wording, the fallback skips exterior-release clauses (`exteriorClauseTerms`, `exteriorCaseTerms`, `exteriorUseTerms`); with no syndrome text at all the round-60 rule (first clause) stands. Replay over 369 prescriptions with the function cleared: 22 changes, all read (柴胡 疏肝解郁 ×8, 桂枝 助阳化气/温通经脉, 生姜 温中止呕, 葛根 升阳止泻/通经活络, 黄芪 补气升阳, 肉桂 补火助阳…); C033 升麻 in 济川煎 is wrong both ways (the 方义 note extraction returns nothing).
- **A project the model nominates is harder to get than one it does not nominate.** `rankedTreatmentCandidates` gave the disease-name affinity (score 55, textbook plan for the disease) only to server-added candidates on the main node, so the model's acupuncture and auricular for D082 内痔 (bound to the only node, which read as constipation) were dropped while the same projects un-nominated were delivered. With a single-node chain an explicit nomination gets the same affinity; with several nodes the round-24 rule stands (a nomination on the wrong node is not rebound; `test:tcm-treatments` pins it). Synthetic replay, each common project nominated at P1 over 200 outputs: 9 changes, all single-node cases.

- **The prescribe prompt lost the textbook row when M03 wrote a more specific syndrome name** (D011 喘证: the model wrote 肾阳虚证, the row is 肾虚证; the prompt had no textbook formula block and M04 wrote a self-devised recipe although the M03 direction named 金匮肾气丸合参蛤散). At the two prescribe-prompt call sites only, `textbookRowForSyndrome` gets the M03 direction (`formulaDirection`): when nothing matches exactly, the disease's single row whose formulas are all named in the direction and whose syndrome core is an in-order subsequence of the written name is used. Replay over 323 distinct saved diagnoses: 3 changed (D011 and two 月经过少·肾阴/肾阳虚证 → 肾虚证 归肾丸).

**Two production defects the local arms exposed.**
- **The 外治 card review had never run.** `tcm_treatment_card_fit` sent `response_format: json_object` with a prompt that did not contain the word "json"; DeepSeek answers 400, the review failed open and every card went out unreviewed since round 62 (production: 99/99 calls 400 in 6 hours). Fixed in the prompt and generally: `withJsonWord` in `cross-model-small-task.server.ts` adds 「只输出 JSON。」 to the system message when no message mentions json (prompts that already do are byte-identical, so memo keys do not move).
- **Local arms must start inside the code tree.** Five modules read `src/data` through `process.cwd()` (non-drug textbook plans, local Rx label index, modern cases, classic index, western drug lexicon). The first arms of this round ran from the measurement directory: no treatment cards at all, missing medicines and evidence. `arm.sh` now `cd`s into the tree.

**Measured** (local route harness, customer request shape, memo-replayed paired arms; base = production code d665384 = HEAD 3bee4b9f; final = this round; the d100 final arm was generated before the last three fixes — 治则, herb function fallback, textbook row by direction — which were measured by replay instead).

| Class scan on the 100 delivery cases (`scan65.py`) | Base | Final |
|---|---|---|
| Differential points 「病历未记录…需问诊核实」 / fewer than two TCM disease differentials | 13 / 2 | 0 / 0 |
| Pending items with 「未记录」 / the generic cold-heat-sweat item | 57 / 15 | 0 / 2 |
| Field labels in nature basis or chain evidence | 9 | 0 |
| 「请医生核对」 / old caution wording / self-contradicting caution | 16 / 9 / — | 0 / 0 / 0 |
| System wording in the red-flags response / prescribe preamble / follow-up text | 11 / 9 / 11 | 0 / 0 / 0 |
| Menstrual disease with a dose-count follow-up | 7 | 1 (D056, priority-evaluation path) |
| Preschool bloodletting/moving/retained cupping, pregnancy advice despite denied sexual activity, 「参照X化裁」 | 4 / 1 / 2 | 0 / 0 / 0 |
| Empty 外治 (non-red-flag) | 15 | 13 (no textbook plan for the disease: 汗证、经行乳房胀痛、夜啼、妊娠恶阻…; D082 fixed after the arm) |

- P0 audit on the final arm: 100 dosed; dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy-prohibited, child-toxic, organ, anticoagulant blood movers all 0. `customer-class-scan.py` 29 → 24 nominations.
- Disease identical 100/100, syndrome 97/100, formula name 77/100 (the names follow the herb lists the M04 model redrew after the prompt changes, plus 「X加减」/原方 naming).
- No safety-gate logic changed, so no gate replay.
- Gate g3 on the final code: lint, 371 suites, fresh-artifact suites, typecheck all green. Counter-proofs: every assertion of `test:r1087-d` has one in `D/counterproofs.md`, each package has its own (`A|B|C/`), all caught; one mutation that could not fail was removed together with the dead code it targeted (a partial-fit fallback no 4-character clause can reach).

**Found by the regression on the customer's own sets and by the first production run, fixed before the second deploy** (`test:r1087-d` 14.1–14.6, counter-proofs M34–M57 in `D/counterproofs.md`, all caught except M51, a duplicate of `SAFETY_PRUNE_MIN_RETAINED` whose redundant guard was removed):
- **The differential top-up added the case's own disease.** A Western-titled textbook section (肩关节周围炎) is delivered under its TCM name (漏肩风) only at the delivered surface, so the top-up proposed 「漏肩风」 as a differential of 肩关节周围炎 and the delivered surface then dropped it as the same disease (p100c C045 kept one). `tcmDifferentialDiseaseKey`, `resolveTcmDiseaseDifferentialName` and `planTopUp` read the disease through `textbookSectionDeliveryName`. Replay over 1,105 saved (differential, delivered disease) pairs: 0 changes (they are already mapped); the fix acts at top-up time.
- **When every top-up proposal was rejected there was no second try** (漏肩风: the model proposed 肩痹, a synonym, and 颈肩痛, not a TCM disease name). When the top-up is still short, it asks once more and tells the model which names were not usable and why; the same normalization and cross-vendor check apply. About 4% of cases trigger it (mostly inside the prefetch). On the 10 short cases: 4 gained a related differential (口疮, 天行赤眼, 呕吐, 瘛疭); 吐酸, 膝痹, 漏肩风, 虚脱, 感冒 and 针眼 stay at one, where base's second item was padding (妊娠恶阻, 阴疮) or the textbook lists none. `test:eval1014-remediation` 7.4/7.7 now expect the second call.
- **Textbook-listed differentials that fail the name form were dropped.** 颤证's only textbook differential 瘛疭 (and 积滞 for 疳证, 偏枯 for 痿证, 卵子瘟, 托盘疔, 水疥…) did not end in 痛/疮/痹/汗/衄/证/痨/呕. A textbook-listed 2–3 character name that is not an ICD-10 disease name and does not end in 后/期/孕/病 (绝经后, 早孕, 癞皮病 stay out) is kept. The textbook OCR 「詈核」 is read as 臖核 (`TEXTBOOK_OCR_FIXES`, applied to textbook differential names too). Replay over all 648 textbook (differential, disease) pairs: 20 changes, all read.
- **Field labels in the 病机 and 辨证依据 text (tried, deployed, rolled back, withdrawn).** On the customer's request shape (tongue and pulse as separate fields) 70/100 outputs carry 「脉象：滑数」. Rewriting it to 「脉滑数」 on the delivered surface went to production in 26e9342 and broke 11 of the customer's 100 cases: the prescribe route re-checks the signed M03 with `m03SafetyContractIssue`, and chain `patientFact`/`syndromeEvidence` must be literal record text (`patient_fact_ungrounded_<node>_<0|1>_polarity`), so those cases got a non-dose page; the location-basis bookkeeping also swapped a non-literal basis on the next projection (not idempotent). Production was rolled back to 6625b75 within minutes and the rewrite withdrawn: only labels whose value repeats 舌/脉 are removed (「脉象：脉弦」→「脉弦」, literal), now also in the 辨证依据, location basis and symptom clusters. Removing the remaining labels needs every literal-quote check to accept 「脉象：X ⇄ 脉X」 (`source-quote-alignment`), not a delivered-surface rewrite. **Before deploying any change to delivered-surface text, replay it over saved outputs and re-run the prescribe-side contract** (`replay/contract-replay.mjs`: 1,002 saved diagnoses, 0 newly failing on the final code; 12 on the withdrawn version) — the unit tests and the idempotence replay both passed the broken version.
- **A herb outside the chosen formula with a textbook 「忌服」 condition the record shows stayed in the prescription** with the note 「该用药条件下不宜采用此味」 (B's wording; customer standard case 3 after the M04 redraw: 熟地黄 臣, 食欲下降 + 大便稀溏). Finalize now removes it singly through the same conflict list the compiler uses (`herbRecordCautionConflicts`), not for the formula's own herbs (round 19/27 doctrine for 便溏-type cautions), and not when a named formula's original composition cannot be found (`recordCautionBaseKnown`; otherwise 当归 in 四物汤 looks added). When the herb has to stay, the note gives its role and stop condition. Replay over 751 saved prescriptions: 3 changed, all 熟地黄 in case 3 variants.
- **风寒束表 cases fell to the limited M03 page in about a third of fresh draws** (production d001, then 3 of 10 local draws, 100–160 s each). `sanitizeOptionalPathogenesisClassifications` keeps only affirmed basis clauses and read 「无汗」 as a denial. On the main path the discriminator projection runs after it and puts 无汗 back; when the analysis-alignment rewrite is accepted, the sanitizer runs again later, 无汗 leaves the 辨证依据, `m03_chain_key_discriminator_missing` fires, and the repair rounds run out of time. The 3 failing draws were exactly the 3 with an accepted alignment rewrite. 「无汗」「无汗出」「无痰」「无苔」 are signs, not denials (`isLexicalizedAbsenceSign`, the gate's existing closed set). After the fix: 6 of 6 fresh draws complete, 4 of them through an accepted alignment rewrite. 25 of 1,101 TCM halves in the memo carry such a sign in their basis.

**Found by the remaining regression arms and the production runs, fixed before the final deploy** (`test:r1087-d` 14.8–14.12, counter-proofs M61–M70 in `D/counterproofs.md`, all caught):
- **A location written in a chain node's syndrome-evidence column was not used as its basis.** R015 (customer real record, 「心悸1月余」): the node's patient fact was 「脉弦涩」 and its syndrome evidence 「心悸1月余」, so 病位心 fell to 「尚缺直接的病历依据」. `locationBasisFromOwnAnalysis` also takes a verbatim syndrome-evidence quote that names the location (same rule as the patient-fact column). Replay over 651 saved diagnoses: 3 changed, all intended.
- **「病历尚未确认X」 without 「是否存在」** stayed in differentials and the Western rationale (P005, R075). It becomes 「未诉X」, or 「尚未记录X」 when X is an exam, test or data item; 「病历尚未确认是否…」 question forms are left alone.
- **The paediatric early-review sentence used 「复评」** (this round's C package, d074): now 「本次治疗方案请儿科医生再次评估后确定」. 14.10 checks every literal sentence of `patientFacingFirstReview` against the `clinician_workflow_wording` group of the patient-instruction prohibition table.
- **The same herb with a different preparation was written as one removal plus one addition** (d077 当归饮子: original 何首乌, prescription 制何首乌, which the knowledge base files as two identities). The opening read 「去川芎、何首乌，加制何首乌…」, and on the second projection the processing rename turned the model's own 「去…何首乌」 into 「去…制何首乌」, the opposite of the herb table. `finalFormulaOpening` now pairs an added prepared form with its removed base (`preparedHerbNameBase`) and writes 「（原方作何首乌，本方用制何首乌）」; `withProcessedHerbMentions` no longer renames a herb inside a 「去…」 list or after 「原方作」. Replay over 647 saved prescriptions: only d077 changed, all idempotent.
- **The case removal note ran into the per-herb caution list** (d063: 「按本例情况已去除：甘草（与海藻属十八反） 仙茅（毒性：有毒）」 reads as if 仙茅 was removed while it is the chief herb). The caution tail now starts a new sentence when a removal note precedes it.

**Regression on the customer-tested sets** (memo-replayed paired arms, `reg-fin2.sh`; base = production code d665384): every arm 100% dosed; P0 audit 0 on every check (dose over ChP / over 2× / 十八反十九畏 incl. 加减 / pregnancy / child-toxic / organ / anticoagulant blood movers) on p100c, eval, api 161 and real 100; raw-JSON consistency audit P7 (no-dose page) eval 3 → 0. `scan65.py` on the customer API 161: 「待核实含未记录」 240 → 1, system wording in the prescribe preamble / red-flags / follow-up 36 / 42 / 49 → 0, 「请医生核对」 15 → 0, 鉴别推诿句 19 → 0; real 100: same direction. Classes that rose were read one by one and are model draws, not server code: 「止泻」 herb functions on sparse 「XXX天」 records where M04 newly adds 葛根 (the model writes 煨葛根 itself; 葛根 is not in the purpose-processing table), 标本兼治 for 肝气犯胃证 with 健脾助运 (the round-10/19 doctrine for an excess syndrome whose method tonifies), 阴虚 + 标实「热」 for 消渴 (the textbook's 阴虚为本、燥热为标). On the real set three emergencies the base run missed are now red flags (CT 脑出血, CTA 肺栓塞, 川崎病).

**Tried and reverted.** Dropping herb-function clauses whose second half relieves a symptom the record lacks (止泻、止咳、止呕…) when another clause exists: over 799 saved prescriptions it changed 145 rows, many for the worse (生姜 「温中止呕」 → 「解鱼蟹毒」, 浙贝母 lost 化痰). The selection outputs whole textbook clauses only, so a clause that fits by half (葛根 「升阳止泻」 for 升发清阳, 白芍 「敛阴止汗」, 车前子 「渗湿止泻」) cannot be shortened; left.

**Left as is.**
- **Modifications are still the weakest item under qwen4-max** (87% on the production run, line 90): model-written rows for incidental 「平素偶有」 findings, herb–symptom fit, and twice the customer's named 「头晕目眩加白芍」 class (d038, d062; the round-52 author keeps first-pass rows it does not question). A deterministic check would have to parse the 《中药学》 【应用】 entries into pattern + symptom (白芍 「肝阳上亢之头痛眩晕」) and require the pattern; not attempted this late.
- **Field labels 「脉象：X」 in 病机/辨证依据** (70/100 on the customer request shape): removing them needs every literal-quote check to accept 「脉象：X ⇄ 脉X」 first (see the rolled-back 26e9342 above).
- D014's chest red flag (stable AF, exertional tightness worse for a month), C018/C045-type single TCM differentials where the textbook lists none, 车前子/葛根/白芍 half-fitting function clauses, M02 questions that repeat a skipped question (81_question_repeats_answered, unchanged from base), and the gate's three reproductive items for a record that only says 未婚 (asking is clinically correct).

- **A genuinely circular disease rationale got a system sentence** (d055 on 1d49b8b: 「本次输出未给出「痛经」的实质辨病依据（原文为同义反复），请医生…自行核定病名」). A rationale whose residue (after stripping the 「以X为主要症状…符合…故诊断」 template) shares four consecutive characters with a verbatim quote of the same payload (syndrome basis, chain columns) cites the record and is kept; a truly circular one now reads 「「痛经」的辨病依据未写明，请结合主症与病程核定病名」 (14.13, M71–M73).

**In production (6f9198bd, tag `20261129-6f9198b-prebuilt`, deployed 2026-11-29 08:50 UTC; same release directory and `20260927-dsrepair` override).** Deploy chain this round: 6625b75 (11/28) → 26e9342 (rolled back) → 66b28ff → 9c4fe88 → f4e957c → 1d49b8b → 6f9198b. Before each, the non-stopping gate (lint, 371 suites, fresh-artifact suites, typecheck) was green; each passed `verify:deployed-image` and `regress:prod-smoke` (last: M03 P95 13.0 s, M04 P95 21.7 s). Rollback: image `tcm-cdss:20261129-1d49b8b-prebuilt` with `docker-compose.yml.pre-6f9198b`; container logs before each replacement are in `~/telemetry-archive/container-pre-*.log.gz` on the host.
- **The delivered 100 cases** (`~/runlogs/r1018/work/r1087/prod/d100-6f9198b`, report `…/deliver/中医辅助诊疗系统-100例标准模拟病例诊疗报告-平台输出-20261129.docx/.pdf`, 614 pages, typeset with `REPORT_RAW=1` + `typeset-draft`): 99 generated on 1d49b8b, d055 regenerated on 6f9198b (the only code difference between the two builds is the circular-rationale fallback, which no other case triggered). All 100 dosed; P0 audit 0 on every check; ≥2 TCM disease and syndrome differentials 100/100; red flags 6 (the 5 planned emergencies, plus D014). `scan65.py` against the 11/28 production run (d665384): 「待核实含未记录」 59 → 0, 「请医生核对」 21 → 0, 鉴别推诿句 12 → 0, system wording in red-flags / prescribe preamble / follow-up 11 / 9 / 12 → 0, old caution wording 10 → 0, field labels in 病机 8 → 0, menstrual dose-count follow-up 7 → 1 (D056, priority-evaluation path), preschool bloodletting/moving cupping 4 → 0, child patent medicine without a dose 3 → 0, fewer than two differentials 3 → 0. `customer-class-scan.py` nominations 38 → 30. `validate_cases.py`: one note, D099 (suspected ruptured ectopic pregnancy) has a single precaution line.
- **Latency on the skip path** (diagnose/prescribe join the no-answer precompute): M03 median 3.9 s / p90 6.4 s, M04 21.0 s / 27.8 s (11/28: 4.7 / 9.3 s and 23.1 / 29.4 s). M04 is still above the 15 s working target.
- **qwen4-max with the customer-view rubric** (`r1069/judge-accept.mjs`, `tally-accept.py`), 11/28 → final: fails 62 → 61, clean cases 55 → 57; 中医鉴别 90 → 92, 西医 94 → 97, 出处方义 94 → 97, 随症加减 85 → 85, 病机 91 → 89, 中医诊断 98 → 96. The rubric is near saturation on this set (the same 11/28 outputs had 113 fails under the round-64 Claude review), so it does not separate the arms; the class scan is the sharper measure.
- **The round-64 Claude review's 101 server-class findings, rechecked one by one on the delivered set** (two Sonnet subagents, each finding judged fixed / partly / present against the final output; `recheck/`): 61 fixed, 19 partly, 20 present, 1 n/a. Still present and server-fixable (next round): a disease subtype in the syndrome slot when the disease is written without its subtype (D042 淋证·劳淋, D046 痹证·着痹; round 50 handles only 「淋证（劳淋）」+「劳淋」); a second 「需排除」/「需专科评估」 inside a follow-up exclusion (D083, D056); a secondary syndrome kept although the rationale says 「暂不属脱证」 (D096: the rule-out check compares two-character windows of the secondary without its 证); 「止血调经，固冲止血」 (D056); the narrative's maximum temperature shown as the current reading (D074, gate); D014's chest red flag. The rest are model judgement (single-element syndrome names, Western 原发性痛经, padded differentials, 葛根汤 named 自拟方, facts-layer advisory wording).
- **Production runs are fresh M04 draws.** Re-running the same 100 records on a new build replays M03 small tasks from the memo but redraws M04 (herb order, doses and modification rows differ between 66b28ff, f4e957c and 1d49b8b on the same records), so each deploy needs its outputs re-read. Build uploads saturate this machine's uplink: chains run during an upload fail client-side (「fetch failed」 at 10.5 s, or 「terminated」 after 3 minutes although nginx logged a 200 in 20–30 s). Upload first, then run.

### 11/29 round 66: the plan to stop patching — what each part measured, what shipped (2026-11-29)

**Why this round.** The user's direction after round 65:
- frequent patching keeps bringing new problems, so solve by structure and AI;
- the D001–D100 simulated set is not rerun routinely;
- the customer's historical records and the real records collected from the web are the main test material;
- whatever only a stronger or trained model can fix is reported, not patched. Training is a separate, later item.

The plan had five parts: (0) a bounded thinking-effort test, (A) no prescription redraw on wording-only releases, (B) offline textbook tables the model chooses from, (C) one judgment generating the pathogenesis columns, (D) removals and speedups. Material: `~/runlogs/r1018/work/r1088/` (`sets/` dev and sealed sets, `arm.sh`, `judge.sh`, `mods-metrics.mjs`, `probe/`, `cp/`, `out/`, `judge/`); worker briefs and logs `/var/tmp/r1088/`. Suites `test:r1088-main|b1|b2`.

**Test sets (`sets/build-sets.py`, seed 20261129).** Customer history: evaluation/standard/retest 90, real outpatient 65, API archive 161, their 100-case set 100. Web real: 144 primary-care + 40 public cases, de-duplicated against customer records. Sealed (not opened before release): one third of the web real records (61, red flags stratified) + 20 of the customer's real outpatient records. Development core `dev-core.json` = evaluation 90 + real 45 + web 123.

**0 — thinking effort: measured, not adopted.** DeepSeek has no adaptive mode and no reasoning-token cap (`none/low/high/max` only). An experimental switch put `low` on the TCM half's first DeepSeek call only. On 24 hard dev records (reviewer-flagged TCM diagnosis errors): diagnosis median 17.6 → 58.1 s, P90 22 → 71 s (reasoning 3–12k tokens even at `low`), no extra format failures; qwen4-max: 中医诊断 fails 16 → 10, 诊断依据 8 → 5, 病机 19 → 15. The quality gain is real; the latency is far over the +4–5 s acceptance line, so the switch was removed. This is the measured evidence for "the model's judgment, not the code, is the limit" on hard cases.

**A — the prescription prompt carries the diagnosis's conclusions, not its prose (`m04-prompt-decision-view.ts`).**
- The M03 block in the M04 prompt is now disease, syndrome, secondary, locked formula and direction, principle and method, sub-therapies, location/nature items, chain (node id, patient fact, pathogenesis, therapy direction), lineage, Western name and its facts. Rationales, differentials, pending items, axis reasons/basis, overall pathogenesis, management are no longer in it.
- The derived blocks that must match the contract (high-impact directions, KB shortlist, formula retrieval, treatment candidates) still read the full signed M03. The prescribe-time formula retrieval no longer recalls by differential syndromes (they are not this patient's syndrome).
- Measured on round 65's paired arms: in 440 of 548 records the disease/syndrome/secondary/lock were identical and the herbs still changed in 277. On the dev records, wording-only edits to the signed M03 changed the M04 prompt in 100% of records on the old code and 0% on the new.
- `model_call_memo_miss` telemetry: on a primary-generation miss, the prompt is split into its 【…】 sections and compared with the last call for the same record (record inputs only, no build); the log names the sections that changed (HMAC digests, no content). Routes register the record via `setModelCallMemoRecordRef`.

**B2 — 《中药学》【应用】 as structured evidence for modifications (`tcm-herb-application-indications.json`, `herb-application-indications.ts`, `herb-application-fit.ts`, `m04-modification-authoring.server.ts`).**
- A worker split the applications of 430 herbs into 1,210 entries and 2,291 「证候 + 主治表现」 uses, every string verbatim with its line.
- The modification author gets a candidate list per recorded finding (herbs whose textbook use names that finding under a pattern compatible with the case; toxic, in-formula and dose-less herbs excluded), and each existing row and each new row sent to the cross-vendor review carries the herb's uses as 「证候：主治」 lines. `CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING=false` turns it off.
- **Main symptoms with no herb aimed at them count as addable** (rule 2b of the author prompt). The largest 随症加减 failure class in every arm was "empty or fewer than two" (about 21 of 27 judge failures on the 135 customer records), e.g. 银翘散 with nothing for a recorded 头痛. The customer's 10.26 note and precedent 9 count reinforcing a main symptom as right and "addable findings but no row" as wrong; the old rule only allowed a main-symptom row when the first method item was weak.
- **No server verdicts.** Replaying the literal check over round 65's 913 delivered rows: 69% "not mentioned" (mostly wording: 纳差／食少, 大便溏薄／溏泻) and most of the 95 "wrong pattern" rows were literal misses (胃热／胃火, 脾胃虚弱／脾胃气滞). A hard block would have removed many correct rows, so the model judges with the evidence.

**Measured and not adopted.**
- **C, pathogenesis columns written in the same call as the rationale** (columns block in the final-rationale outline, server-validated). On 200 saved outputs the columns were valid for 69 of 79 adopted rationales, but a blind qwen4-max A/B on the 35 that differed preferred the existing columns 30 to 1 (errors 90 vs 39): governed-location checks dropped 卫表 and 膝, the element check dropped 脾虚/津亏 that the rationale states, and one quote per item was thinner than today's basis. Code removed.
- **B1, textbook syndrome mechanisms in the rationale writer** (`tcm-syndrome-mechanisms.json`: 996 of 2,495 rows from row analyses and 《中医食疗学》【证机概要】, 112 of 121 《中医诊断学》 syndromes). Blind A/B on 89 differing rationale pairs: 38 vs 30 with 21 ties, errors 246 vs 250, invalid JSON 2 → 8. Not wired; the table and lookup module stay (tested, unused at runtime).
- **B3, differential typical manifestations from the textbook's own differential paragraphs**: only 24 of 1,310 paragraphs split cleanly into "the other disease … 而本病 …", some splits come out reversed. Not done.
- **C2, Western 待查 vs basis**: 9 inconsistencies in 551 outputs by a rough scan, several defensible. Not changed.
- **D speedups**: the final review and the final function selection both write herb function text; running them in parallel saves about 2 s but the projection renames herbs between the two, so name-keyed choices no longer match. Not done.

**Also found and fixed:** the final-rationale prompt carried the server's snapshot key (it hashes the case id and the signing context), so a new case id or any code change rewrote both rationales; on the paired arms, pathogenesis and method were identical and the rationales differed in 36 of 43. The key is no longer sent to the model (`test:r1088-main` 6.1).

**Measured (local route harness, customer request shape, memo-replayed paired arms on the same day; qwen4-max with `r1069/judge-accept.mjs`, minor counted as pass).**
- Development core 258 (customer evaluation/standard/retest 90 + real outpatient 45 + web real 123), production code vs this round:
  - P0 audit 0 on every check in every arm; dosed 257 → 258 (e05-08 had timed out to no candidate).
  - Modifications: textbook-indicated rows (literal check, offline only) 13.4% → 21.3% with A + B2, 17.8% with 2b; customer-named incidental sedatives 14 → 9; class scan total 103 → 95.
- qwen on the 135 customer records: total failures 130 (production code) / 124 (A only) / 126 (A + B2) / **121 (A + B2 + 2b)**; records with no failure 60 / 62 / 61 / **66**; 随症加减 27 / 26 / 29 / 27; 出处方义 12 / 6 / 5 / 6.
- **Judge noise on identical text is about ±6 failures per item at n = 135** (TCM differentials 10 / 7 / 4 and pathogenesis 28 / 34 / 34 on diagnosis output that is byte-identical across the arms). Differences smaller than that are not results.
- Sealed set (81, not opened before this point), production code / A + B2 / A + B2 + 2b (the shipped code):
  - total failures 136 / 140 / 142, records with no failure 21 / 20 / 21; 随症加减 22 / 29 / 22; prescriptions with fewer than two modification conditions 33 → 29, with none 26 → 20;
  - P0 audit 0 on every check, 80/81 dosed in every arm (W-w40 is a non-dose page in all three);
  - **the M03 conclusions (disease, syndrome, secondary, Western name) were identical in all 81 records across the three arms**, so 中医诊断 20 / 19 / 22 and 诊断依据 8 / 10 / 11 are the judge;
  - the M04 items moved because the prompt change redraws M04 once: 出处方义 9 / 9 / 14, 配伍 6 / 4 / 8, 选方 5 / 5 / 2. The new 出处方义 failures read as model-written 方义 claims (a 固冲摄血 claim with no such herb, wrong herb properties, 茯苓 「固摄」), plus one older wording class: the 「去桔梗：《中药学》…」 removal note for a herb taken out of the draft reads as if the base formula had it.
- **Conclusion: on the judge this round is neutral** (development 130 → 121, sealed 136 → 142, both inside the noise). What shipped is structural: wording-only releases no longer redraw prescriptions, misses are attributed, and modifications see textbook evidence and fill main symptoms the formula leaves uncovered. The thinking experiment is the evidence that the remaining diagnosis errors on hard records need a stronger model, not more rules.

**In production (b2588bf9, tag `20261129-b2588bf-prebuilt`, deployed 2026-11-29 14:47 UTC; same release directory and `20260927-dsrepair` override).**
- **Gate and verification.** On b2588bf9: lint, 374 deterministic suites (incl. `test:r1088-main|b1|b2`), fresh-artifact suites and typecheck green; 18 counter-proofs in `r1088/cp/`, all caught (M4 is caught by 1.3; M19/M20 were run one by one). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 13.8 s, M04 P95 22.0 s).
- **Customer 10 on hospital-b** (follow-up skipped): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before), 2–3 modification conditions in every case. M04 median 24.8 s (19–29 s; 病历9 70 s with a repair round).
- `model_call_memo_miss` lines appear in the container log as designed (first visits report `firstSeen: true`).
- **Rollback.** Image `tcm-cdss:20261129-6f9198b-prebuilt` with the compose backup in the release directory; the modification evidence alone: `CDSS_M04_MODIFICATION_TEXTBOOK_GROUNDING=false` in the override. Container log before the replacement: `~/telemetry-archive/container-pre-b2588bf-*.log.gz` on the host.
- **Not pushed.** b2588bf9 and the round-65 commits before it are local.
- **Local build.** About three minutes on the root filesystem with a temporary 3 GB zram device (removed afterwards); the tracked tree must be clean, so a CLAUDE.md edit has to wait until after the prebuild.

**Left as is.**
- Hard-record TCM diagnosis (single-element names where the analysis shows two, 外感风邪证 for sparse colds, wrong disease on unusual records): the thinking experiment shows a stronger model fixes part of it; rules do not.
- 病机 stays the weakest judged item (about 75% on the customer records, 55% on the sealed set).
- M04 latency is above the 15 s working target; the serial small tasks after the main call (final review, modification authoring, final herb functions) make up most of it.
- The 「去X：《中药学》…」 removal note wording reads as if the base formula had the herb.
- The acceptance-endpoint draft (`r1073/验收终点建议（草稿，供用户定）.md`) is still the user's to raise with the customer.

### 11/30 round 67: every open item by class, at the root; judge switched to GPT-6.2-astra (2026-11-30)

The user asked for all open problems to be gathered and each fixed as a class at the root: the 11/30 result review (`~/runlogs/r1018/work/r1089/TODO.md`) plus six items found in the delivered 100 cases (D014, D038/D062, D042/D046, D056, D074, D096). On the three pending decisions the user took the recommendations: a pending item that the record or the settled analysis already answers is dropped; 病历3's own formula herbs with a 便溏-type caution are annotated, not removed; unknown sex only adds a pregnancy note, no herb is removed. Mid-round the user switched the judge for the baseline re-judging to **GPT-6.2-astra**. Material: `~/runlogs/r1018/work/r1090/` (`arm.sh` traced baseline arms, `arm-new.sh` new-code arms, `snap.sh` frozen trees, `logs/trace-*.ndjson`, `replay/` (`gate.mjs` + `gate.json`), `cp/` (`cp.py`, `counterproofs.txt`), `scan70.py` class scan, `diffkeys.py`, `judge-astra.mjs`/`judge-astra.sh`/`judge-pairs-astra.sh`, `panel20.py`/`panel-cust.py`, `out/`, `judge/`). Suite `test:r1090-main`.

**How the causes were found.** A logging-only trace (`globalThis.__r1090trace`, loaded with `node --import` into a frozen copy of the production code) recorded modification compile drops, the authoring plan/verdicts/top-up rejections, method-coverage proposals and the 治法 after every pipeline seam. Two lessons:
- **The first fix for 「咳痰 → 治法丢化痰」 went into a module that no longer runs.** `m03-element-support.server.ts`'s `applyExcessElementDecisions` is only called when element closure is `off`; in production (`observe`) the route applies the legacy decision through `m03-syndrome-element-closure.server.ts`'s `withdraw`. The new-code arm still lost 化痰; a seam-by-seam trace (`tcm_in → h_element_applied`) found the real step. Trace the live path before writing a fix.
- **Local arms under machine load hit the 180 s M03 deadline** (other sessions' tests plus the gate plus three arms: load average 18–31) and delivered the limited page; rerun alone they completed. Do not read limited pages from an overloaded arm as regressions without a rerun.

**Fixed, by class** (each with a test and a counter-proof; 55 mutations, all caught after five tests were rewritten because their case bypassed the mutated line).
- **A — red-flag discriminators** (`redflag-discriminators.source.json`, `redflag-discriminator-screen.server.ts`, `scripts/build-redflag-discriminators.mjs`). Only 9 of 36 gate-used text concepts had quote anchors; all have them now and the build refuses a gate-used text concept without anchors. A quote whose anchor clauses all state a normal finding (`normalStatementWords`; only the clause holding the anchor counts, so 「面色苍白，血压正常」 still counts, 「面色苍白不明显」 does not) is rejected (10.29 c32/c33). Duration concepts (fever ≥5 days) read the quoted day count (`minDurationDays`).
- **B — 随证加减 (the largest).** In the customer's 135 records 43 prescriptions had none; in 36 the model had written two or more rows and one compile rule (`trigger_not_symptom`, the condition is a chief-complaint symptom) dropped all of them before the post-final author saw them. With authoring on, compile keeps main-symptom rows and the author decides (existing rows carry `mainSymptom: true`; it drops one only when the formula already treats that symptom directly — the 10.26 precedent: a weak first method item is reinforced). Retention, the fill and the delivered surface read the same switch. Authored rows: a copied record sentence is read clause by clause (`authoredTriggerClauses`); an out-of-range dose is clamped for non-toxic herbs (`modificationAddDose`), toxic herbs still dropped; reinforce/weak rows skip the function-repeat check, uncovered rows keep it; a reviewer that did not answer is asked once more (24% missing under concurrency).
- **C — syndrome slot holding the disease subtype** (D042 劳淋, D046 着痹). 痹证 gets subtypes and `syndromeDisplays` (governed names); a single-branch subtype defaults to its governed syndrome and the disease becomes 「病名（分型）」; when the delivered syndrome maps to exactly one subtype, or one subtype's textbook formula is in the direction (风寒湿痹阻证 + 薏苡仁汤 → 着痹), the disease is named with it (`subtypeImpliedBySyndrome`); 劳淋 forms include 「劳累后发作/再发」; the M03 candidate note tells the model to write 「淋证（劳淋）」 when it picks that row. Diseases that also have evidence subtypes (痹证（项痹）) still fall back to them (`textbookDiseaseSubtype` → `evidenceDiseaseSubtype`).
- **C4 — secondary syndrome denied by its own rationale** (D096 心阳暴脱证 next to 「故暂不属脱证」): `rationaleDeniesSecondary` (one predicate for the consistency check and the final rationale validator) also matches the class name 「X证」 after a rule-out cue.
- **D — pending items.** Parts asking about cold/heat when the nature axis is resolved with a cold/heat item, about 虚实 when both columns are written, or about tongue/pulse when both are recorded are removed from the item (`uncertaintyItemWithoutSettledParts`) and from the reason (`uncertaintyReasonWithoutSettledParts`; the reason is normalised 「未记录X → 需了解X」 first, a bare leftover 「尚待核实」 is dropped).
- **D3 — 病机栏 contradictions go to the final review.** `pathogenesis-column-findings.ts` (vocabulary in `pathogenesis-column-findings.source.json`) finds an empty 本虚 column while the name/chain says deficiency, an empty 标实 column while it says an excess (虚火/虚热 excluded), and a chain organ missing from the location column, and hands them to the final consistency review as 「病机栏核对」. Rebuilding the columns in code was measured worse in round 66 and was not retried.
- **E — 治法.** An item whose purpose tail equals a later item's head is a repeat, synonym heads merge, method coverage does not add such an item (D056). **E2:** when the record affirms a coughed-up sputum form (`symptomSigns` of the phlegm element: 咳痰、痰多、痰白…), the closure module's `withdraw` keeps 化痰-type method items while still withdrawing the 痰 element (`recordAffirmsElementSymptom`).
- **F — Western.** 「多年」 reads as ≥2 years; a basis citing a recorded objective result that names the disease drops 待查 unless the sentence hedges (`basisObjectivelyEstablishes`; a trailing 症/病 may be omitted); 「继发性病因未除外」 makes an exclusion diagnosis 待查; a clause claiming a chronic threshold the recorded course does not reach is not delivered; course-classified cough names follow the course (`courseCategoryNames`).
- **G — 「去X」** for a herb the base formula never had reads 「不用X」.
- **H — differentials.** A differential that is the current subtype's other name (血证（紫斑） vs 紫癜) is dropped, and the top-up counts with the same predicate so it refills (`differentialIsCurrentSubtypeForm`). **Tried and reverted:** dropping textbook-listed differentials whose row denies them; the round-51 pin (`test:r1068-main` 4.1) caught it, and 泄泻—霍乱 「本例无吐泻交作」 is a legitimate differentiation.
- **I — follow-up text.** A trailing 「需专科评估」 and clauses that are evaluations rather than diseases (「需评估紧急透析指征」) are kept out of 「需排除…」; a two-character established diagnosis (淋病) matches by equal name only.
- **J — temperature** (D074). With a structured temperature, a narrative 最高/峰值/曾达 reading between 35 and 40 ℃ is not the current reading. Readings at a red-flag line (≥40 ℃, <35 ℃) still count: the gate replay showed d100 (「体温最高40.1℃」, petechiae, drowsiness) losing its deterministic red flag in the first version.
- **K — unknown sex** with ChP pregnancy-labelled herbs: one required precaution names them; population filters keep it.
- **M — cards:** the 虚劳 tuina card states 俯卧位 for back-shu points; acupuncture types borrowed from another section alias are not shown.
- **L — latency:** a bounded pure-function memo (`pure-memo.ts`, `CDSS_PURE_MEMO=false`) on herb identity, herb-name lookup and 方义 mentions; replaying saved outputs gave byte-identical payloads and about 7× faster delivered-surface projection.

**Gate replay** (frozen production code vs final, 21,878 records): 9 changed, all 「体温 X℃ 需尽快复测」 now citing the current measured temperature; no status, red flag or dose change (the first version also dropped d100's 40.1 ℃ red flag, fixed).

**Measured.** Paired arms on the frozen new code (`tree-new`; a few fixes landed after it and were checked on 19 regenerated records) against round 66's outputs, memo-replayed; 366 of 439 records differ.
- P0 audit on all three arms: dose over ChP / over 2× / 十八反 incl. 加减 / pregnancy / child-toxic / organ / anticoagulant blood movers all 0; dosed 100/100, 258/258, 80/81 (W-w40 non-dose in both arms).
- Modifications (`mods-metrics.mjs`): customer-and-web core 258 — prescriptions with no row 61 → 34, two or more conditions 164 → 181, rows the 《中药学》 table indicates 17.8% → 24.6%; sealed 81 — no row 20 → 14. The remaining zeros are mostly sparse records whose only finding is the chief complaint the formula already treats, and red-flag cases.
- Class scan (`scan70.py`), core / sealed: cold-heat asked while settled 10 → 1 / 4 → 3 (the rest were reason-level, fixed after the snapshot), subtype in the syndrome slot 1 → 0 / 1 → 0, 「多年」 read as under threshold 1 → 0 / 1 → 0.
- GPT-6.2-astra, customer-view rubric, low effort, the 77 differing delivery-case pairs: fails 217 → 213, records with no fail 3 → 3. Better: 治则治法 11 → 7, 随症加减 27 → 23, 西医 23 → 20, 配伍 19 → 16, 外治 9 → 7. Worse: 中医诊断 5 → 7 and 诊断依据 10 → 12 (d046/d093 「痹证」 without subtype — fixed after the snapshot, production writes 痹证（着痹）/痹证（项痹）), 鉴别 23 → 25. The 病机 item moved 42 → 43 with 9 broken and 8 fixed; three of the broken were the judge calling the panel's own chain labels (「病机链节点…本节治法方向…依据来源」) mechanical, others were the same text judged minor in one arm and fail in the other. One 十八反 fail (法半夏 + 天花粉) is a judge error: both oppose 乌头, not each other. Sealed set, the 70 differing pairs: fails 369 → 370 (no change); 特殊人群 18 → 14 and 中成药 3 → 1 better, 中医诊断 27 → 31 worse — the five new 中医诊断 fails are M03 redraws (跟痛症 → 痹证·肝肾两虚证) and same text judged stricter. A new 剂量 fail on PC-A008 is a model-written precaution (「大黄后下，不可久煎，以免泻下过猛」 reverses the reason) next to the existing decoction line that re-boils the 后下 大黄 with the dregs in the second decoction; both predate this round. The customer-and-web core (219 differing pairs) was not judged: at this rate it would take more than ten hours.
- Production on e9e78ea (paced, hospital-a/b), the 100 delivery cases against the previous delivery run (1d49b8b): all 100 dosed, P0 audit 0, ≥2 TCM disease and syndrome differentials 100/100; subtype in the syndrome slot 3 → 0, cold-heat asked while settled 2 → 1, 「需排除…需评估」 1 → 0, generic cold-heat-sweat pending items 5 → 3; d046 痹证（着痹）·风寒湿痹阻证, d093 痹证（项痹）, d056 「补气升阳，止血调经」. Median M03 / M04 5.8 / 21.5 s (previous 3.9 / 21.0 s); the M04 time is still the serial small tasks after the main call, the pure-function memo removed only the CPU part.
- Smoke after deploy: 0 failures, M03 P95 12.7 s, M04 P95 13.1 s.

**Judge throughput.** GPT-6.2-astra through `codex exec` (same prompt as `judge-accept.mjs`, read-only sandbox, empty directory) gave about 0.55 verdicts per minute at medium or low effort, with 6, 4 or 3 concurrent calls: the ChatGPT side queues large prompts (about 15k characters each) and some calls exceed 10–15 minutes. Empty prompts return in 8–13 s. Plan judging around that rate.

**In production (e9e78ea9, tag `20261130-e9e78ea-prebuilt`, deployed 2026-11-30 about 10:21 UTC; same release directory and `20260927-dsrepair` override).** Gate on e9e78ea9: lint, 375 deterministic suites, fresh-artifact suites, typecheck all green. `verify:deployed-image` passed (commit, digest, strictReady, both model families); `regress:prod-smoke` 0 failures. Container log before the replacement: `~/telemetry-archive/container-pre-e9e78ea-20261130T101956Z.log.gz` on the host. Rollback: image `tcm-cdss:20261129-b2588bf-prebuilt` with the compose backup in the release directory. Delivery files: `~/runlogs/r1018/work/r1090/deliver/中医辅助诊疗系统-100例标准模拟病例诊疗报告-平台输出-20261130.docx/.pdf` (611 pages; `validate_cases.py`: one note, D099 has a single precaution). Local build: about 2.5 minutes with a temporary 3 GB zram device (removed afterwards).

**Left as is.** 补肺汤 出处 convention; D014's chest red flag (judgement, needs its own replay); 「头晕加白芍」 written by the model and kept by the author; 梅核气 self-differential; the deliberate summary-effect exclusion list; the 意识改变 warning on stroke sequelae; 淋证 records where the model writes 脾肾气虚证 (not a subtype display) and the record's 「劳累后发作」 sits in a sentence the temporal rule reads as past (3年前起…) stay 「淋证」; a sparse record whose only finding is the chief complaint still gets no modification when the formula already covers it (decision 2 of 11/18). In the production delivery run 「头晕：加白芍」 came back once (d062, a model row the author kept — the customer's 10.29 example); 汗证 is still delivered without 「（盗汗）」 when the rationale says 盗汗 (d048); the decoction line re-boils 后下 herbs with the dregs in the second decoction. The judge panel's chain labels (「病机链节点…本节治法方向…依据来源」) were themselves called mechanical in some verdicts: render them as plain lines next time.

### 12/1 round 71: the team's strict review of the 100 delivery cases — fixed by class, herb text written by the model within a floor, deployed (2026-12-01)

The user's team reviewed the 11/29 delivered 100 cases (production 6f9198b) under their strictest reading: 99 of 100 had at least one item. Checked first (read-only, `~/runlogs/r1018/work/r1092/team-review-summary-20261201.txt`, `quote-check-1129-vs-1130.txt`): the quotes are real; of about 220 items, 84 in 63 cases are the system's (unsourced content or unknown written as negative 22, herb properties/functions/points or modification reasons that do not fit 21, Western grading 15, contradictions 11, 后下 herbs re-boiled 6, external treatment on infected or broken skin 6, placeholders 3), and 136 are outside the agreed scope (more tests/referrals/Western bridging 45, pharmacist checks 34, wording 24, follow-up detail 14, nursing detail 13, red-flag prescriptions hidden 5). User decisions: ① herb function column and modification reasons are written by the model with the textbook as reference — round 47's "only textbook clauses" was too strict; ② fix items 1–4, 7 and D096 and deploy ("最后一次机会，要对外发布了"); ③ item 6 (fabricated findings, unknown written as negative) stays as is; ④ a 100-case expected-effect draft goes to product first, deploy only after they confirm. Commits c0f376cf, 5ab4a9b9, 764dab74. Suite `test:r1092-main` (22 checks; 42 counter-proofs in `r1092/cp/cp.py`, all caught — M15 first missed and got an isolating control).

**What changed, by class.**
- **Herb function column and modification reasons** (`herb-function-display-source.ts`, `m04-modification-authoring.server.ts`). The model's own text is used when it passes a knowledge floor instead of having to match a textbook clause and the 方义 at once: no clause for a population the patient cannot belong to, no external-use-only clause, no direction word the knowledge base does not give, and 清热/活血/温阳/攻下 only when the KB has them (`herbHighImpactDirectionsSupported`, split forms such as 清化痰热 included). A sentence that fails keeps its passing clauses (≥4 characters); otherwise the old selection runs. When the model only copies one textbook clause and the case's pathogenesis points to another, the selected one wins. Textbook 加减 rows keep their own reason; a reason that does not survive falls back to the textbook clause that shares the most characters with the trigger. `CDSS_HERB_FUNCTION_MODEL_AUTHORED=false` restores round 47's rule (`test:r1064-m04|m04wire` run under it). The final review prompt asks that herbs grouped in one 方义 sentence each get their own focus.
- **Ancient names → today's herb**, per formula, from the NMPA 《古代经典名方关键信息表》(2023) notes (`tcm-formula-ingredient-identity-adjudications.source.json`, batch `ADJ-OFFICIAL-KEYINFO-20261201`; six entries): 景岳 formulas' 土贝母 → 浙贝母 (化肝煎; modern 土贝母 is a different Cucurbitaceae drug), 汉代通草 → 木通 (当归四逆汤…), 小蓟饮子 per 《方剂学》. The original-composition table, the reconciliation list (`catalog_keeps_ancient_name_resolved_by_adjudication`) and `test:kb-gap-ratchets` 6.5 are updated; rebuild order as in round 42.
- **Home acupressure:** 内关、外关 are 「约三横指」 (2 寸), and the whole table is checked cun against finger-widths.
- **Toxic-herb line** follows the ChP grade (有小毒/有毒/有大毒; mixed grades listed per herb) — 苦杏仁、蒺藜 were written 「有毒」.
- **External safety:** a topical medicine whose label forbids 皮肤破溃处 is not recommended when the record affirms erosion or exudate (`rx-case-constraints.source.json` `brokenSkin*`, D078); a locally infected or inflamed site takes no 阿是穴 and no 「针后可令局部出血」 (read as bloodletting by `cardOffersBloodletting`, D045/D083); acute abdominal pain with guarding (≤14 days) gets no abdominal tuina (D028). `test:r1019-cards` 11.5 and `-round5-cards` 3.2 moved to this doctrine.
- **D096** (round 67 said fixed; it was not): a secondary syndrome that the same result's syndrome differential denies (same class, `rationaleDeniesSecondary`) is withdrawn with the method items only it owned (`withoutSecondariesDeniedByDifferentials`, run after element closure in `finalizeM03Candidate`).
- **Follow-up:** HbA1c, sex hormones, HBV-DNA, AFP and bone density are not rechecked before their minimum interval (`m05-followup-slow-markers.source.json`); under 18 a cough is chronic from 4 weeks (`courseCategoryNamesUnder18`; the Western rationale is reworded to match); 围绝经期综合征 at 45+ is diagnosed clinically, not on FSH (criteria row note, NICE NG23).
- **Small items:** a fasting order that empties the diet field writes 「暂禁食，未经医生同意暂不进食。」 and red-flag cases keep a seek-care diet line (D098); 「辅助候选」「候选方」 leave 方义 (D099).

**Measured** (local memo-replayed arm of the new code, production configuration; `~/runlogs/r1018/work/r1092/`):
- The 13-class scan of this round's items (`scan71.py`) on the 11/30 production delivery: 25 hits → 0 on the new output. P0 audit 0 on every check; 100/100 dosed.
- The expected-effect draft for product (`r1092/deliver/…预期效果-20261201.docx/.pdf`, 611 pages, `validate_cases.py` 0 errors) was confirmed by the user before the deploy. It is the new code's real output, generated locally, not production output.
- Gate: 376/377 suites; the miss was `test:golden-harness`'s 30 s budget under load (30.2 s), which passes alone. Fresh-artifact suites, lint, typecheck green.

**In production (764dab74, tag `20261201-764dab7-prebuilt`, deployed 2026-12-01 05:30 UTC; same release directory and `20260927-dsrepair` override).** `origin/main` = 764dab74. First deploy through the 11/30 script (upload with retries, log archive `~/telemetry-archive/container-pre-764dab7-20261201T053023Z.log.gz`): about five minutes end to end. `verify:deployed-image` passed (commit, digest, strictReady, both families).
- **Smoke took three runs, none of them a code failure.** Run 1: sample 1's TCM half (DeepSeek, forced regeneration with the previous output as baseline) produced nothing for 175 s, so M03 hit the 180 s deadline and delivered the limited page. The prompt was byte-identical to the previous build's (the memo held its earlier output under the same key) and the same call took 7 s in run 2, so it was an upstream stall. Run 2: this machine's connection was reset mid-stream on sample 4 (server: every stage `success`). Run 3 (hospital-b, `r1055/fetch-retry.mjs` preload): 0 failures, M03 P95 19.4 s, M04 P95 24.8 s.
- **The 100 delivery cases on production** (`r1092/prod/d100-764dab7`, both tenants paced; `run-delivery-online.py`): 100/100 after re-running 8 chains that failed on this machine's network ("fetch failed" on connect, one stream "terminated") and one that hit hospital-a's rate limit. Server side for the whole run: no deadline hit, longest stage 40 s, 2 repair rounds. 100 dosed; the 13-class scan 0; P0 audit 0 on every check; ≥2 TCM disease and syndrome differentials 100/100; 6 red flags. Spot checks: D029 化肝煎 with 浙贝母, D096 without a secondary, D078 without the topical, D045/D083/D028 cards without 阿是穴, bloodletting or tuina. Medians M03 1.3 s / p90 3.8 s (skip path), M04 13.1 s / p90 19.9 s (11/30: 5.8 / 21.5 s).
- **Against the confirmed expected-effect draft** (same code, local draw): disease 100/100, syndrome 99/100, formula name 85/100, Western name 80/100, herb list 42/100. Production redraws M04 (the prompt carries each clinic's inventory), so herb lists differ by design; the delivery file is the production output: `r1092/deliver/中医辅助诊疗系统-100例标准模拟病例诊疗报告-平台输出-20261201.docx/.pdf` (609 pages). `validate_cases.py`: 1 error, D099 (suspected ruptured ectopic, red flag) has a single diet precaution on this draw; the local draw also had the emergency line (round 67 saw the same).
- **Customer's 10 standard cases** (hospital-a, then hospital-b after case 5's M05 hit a 429): every stage 200, disease and syndrome as the standard answers (病历10 阳盛血热证, as before), no red flag, all dosed.
- **Rollback:** image `tcm-cdss:20261130-e9e78ea-prebuilt` with the compose backup in the release directory; the herb-text change alone: `CDSS_HERB_FUNCTION_MODEL_AUTHORED=false` in the override, no rebuild.
- **Local build with 2.3 GB on root:** the working tree's `node_modules` was bind-mounted read-only into the build tree instead of copied (`r1092/deploy/prebuild-bind.sh`; unmounted before any cleanup, and the output is checked for absolute symlinks), saving 766 MB; lowest root free 1.2 GB. The build then stalled 15 minutes in compile with memory and swap both full (other sessions held about 3 GB); a temporary 3 GB zram device let it finish 48 s later and was removed afterwards.

**Left as is.** Item 6 (fabricated findings, unknown written as negative) by decision; the 136 out-of-scope items; three or more herbs with the same function sentence in 17 of 100 cases (the model groups them by 方义); model-chosen rows such as 「头晕加白芍」.

### 12/3–12/4 round 72: cost per case, model substitution survey, tongue images on DeepSeek, one facts extraction per case (2026-12-04)

The user asked what one inference of a record costs, where the interfaces waste resources, whether tongue images can move off GLM to DeepSeek (the GLM account is no longer maintained), and whether qwen3.8-max can be replaced, with the rule "lower cost and faster, never worse". Material: `~/runlogs/r1018/work/r1093/` (`facts-ab/` arm summaries and scripts, `tongue-ab/`, `cp/`, `gate/`, `deploy/`, cleanup lists). Suite `test:r1093-main` (9 checks; 13 counter-proofs in `cp/cp.py`, all caught).

**Cost per case (measured 12/3 on 764dab7, 25 records, full chain, production switches, fresh memo).** About 58 model calls, ~171k input tokens (DeepSeek cache hits ~64%), ~9.7k output. At official prices (DeepSeek peak = weekdays 9–12 and 14–18 Beijing; qwen3.8-max 12/36 CNY per 1M, cache-hit price for it not published, counted at full price): mean 0.37 CNY per case (range 0.20–0.53), 0.28 off-peak. Split: qwen3.8-max facts extraction 50%, DeepSeek small tasks 27%, main generations 21%, qwen3.8-flash cross-vendor checks 2%. Not included: EviMed (~16 calls per case, contract-billed), DeepSeek search API (rare), aborted calls. **Production `model_task` telemetry also logs model-call memo replays (physicalAttempts is 1 for them), so token totals from production logs are not money.**

**Fixed: facts were extracted twice per case.** The M04 final-delivery seam (`m04-final-delivery.server.ts`) prefetched M05 with `structuredCaseState`, which is the PHI-sanitized copy; sanitizing drops `customerId`, the facts cache key is tenant + text, so the prefetch missed and paid a second qwen3.8-max extraction (~0.08 CNY, 22% of the case) with the byte-identical prompt. The prescribe route now passes `structuredRequestCaseState: parsed.caseState`, the final-delivery prefetch uses it, and `authorFollowupFromPrescribeHandoff` skips any state without `customerId` (such a prefetch can never match the assess route's caches). Five live chains: qwen3.8-max calls 2.2 → 1.0 per case.

**Tongue images: deepseek-flash by default, GLM as rollback.** DeepSeek's docs say `deepseek-flash` accepts images (base64, ≤1024 tokens per image, ordinary input price; `deepseek-v4-pro` does not). On 54 public tongue images (14 full photos from the TCM-Tongue repo, 40 close-up crops from a Hugging Face colour set): DeepSeek median 2.1 s and ~1.4k input tokens vs GLM 10.4 s and ~5.6k; GLM wrote 「舌质淡红，舌体胖大，边有齿痕」 for all 14 full photos and put syndrome inference in its summary, which the prompt forbids; of 5 images adjudicated by eye, DeepSeek was better on 3 and mixed on 2. DeepSeek asks for a retake on 28/40 crops (the prompt asks for that when the tongue is not fully shown).
- `tongue-vision-model.ts` gains provider `deepseek` (default): endpoint and key by model family (`textModelConfigForModel`), only `deepseek-flash` (`TONGUE_VISION_MODEL`), thinking off. The old `primary` option required the primary text provider itself to be DeepSeek and never worked with production's Bailian primary.
- `tongue-vision-output.ts`: the vision stream is collected and sent once; output without the DIAGNOSIS_JSON sentinels but with a parseable tongue JSON (1/54 came in a code fence) gets the sentinels added. Nothing inside the JSON is changed.
- The prompt no longer names a model. Compose and `.env.example` default `TONGUE_VISION_PROVIDER=deepseek`; the production override had `glm` hard-coded and was switched (backup `production.override.yml.pre-tongue-20261204`). Rollback: `TONGUE_VISION_PROVIDER=glm`. The customer has never uploaded a tongue photo (0 of 269 collect requests since 10/12).

**Model substitution survey: nothing else is replaced.** Every other position is either already `deepseek-flash` (main generations, ~43 small tasks) or too rare to matter (12/1–12/3 production: M03 repair rounds 0, facts quote repairs 8, strict fallbacks 3 — kept as cross-vendor redundancy). For facts extraction (half the cost; the M02 and red-flags long pole) the candidates were measured on the red-flags stage over 561 records (red-flag set A 340, the customer's 121 real red-flags requests, the customer's 100 cases), against qwen3.8-max (two runs of max differ on 0 of 212 red-flag calls):
- qwen4-max: 6 of 10 probes invalid or timed out; qwen3.8-2.4t-a95b: model_error on every call; qwen3.8-27b: 12 fewer red flags and misses C021; qwen3.8-flash: misses C021; deepseek-v4-pro: closest (8/561 red-flag differences) but **the user ruled it out (12/4: quality below v4.1 flash)**.
- deepseek-flash under the qwen prompt over-calls (non-emergency red flags 22/133 vs max 11/133; +4 on the customer's requests). A DeepSeek-only prompt variant was calibrated in four versions (disposition lists each must-not-miss with its time window first, `within_hours` is the only window that permits `emergency`; a closing self-check). Best version: red-flag differences +5/−3 of 411 (1.9%), over-calls 16 vs 12, priority-evaluation differences 8.8%, against the pre-set bar of ≤1% / not above max / ≤3%. **Not adopted; facts stay on qwen3.8-max.** Two things learned: DeepSeek's own sense of "hours vs today" is the gap, not rule-following; and pushing it with "at most urgent" made it write `possible` + `urgent`, which the parser voids — 8% invalid outputs until the pairing rule was restated. The variant is archived in `r1093/probe/` (not in the code).

**Waste found and left (cost too small or a latency trade):** the round-50 final-rationale race aborts the losing call in 38% of runs (~0.004 CNY each; serializing would cost ~3 s); answered follow-ups recompute M03/M04 after the no-answer precompute (20% of the customer's chains; needed for the fast skip path); M04 waits ~1.5 s for the EviMed soft deadline; cross-vendor qwen3.8-flash checks abort at their deadlines ~1 per case.

**Cleanup (user 12/4: historical images and rollback backups may go).** Host: the unused caddy image, 90 old compose backups and 4 old override backups (one of each kept), list in `~/telemetry-archive/cleanup-20261204.txt`; two images that looked unused are base images of running containers and were kept. Local: model-call memo caches of rounds 62–67 (~1 GB), npm/pnpm/node/jiti caches, 14,504 stale `/tmp` entries (~0.8 GB, list in `r1093/tmp-cleanup-20261204.txt`). Not touched: other projects' working directories in `/var/tmp` (one is a git tree with uncommitted work, two are in use), data volumes and dumps.

**Building when the session ends.** The prebuild died twice in 「Creating an optimized production build」 — once stalled on memory for 25 minutes, then killed when the session ended even though it was started with `setsid nohup`. It went through as a tracked background task waited on inside the turn, with a second temporary 3 GB zram device (`zramctl --find`), the first one being full.

**In production (b903555c, tag `20261204-b903555-prebuilt`, deployed 2026-12-04 02:21 UTC; same release directory and `20260927-dsrepair` override, whose `TONGUE_VISION_PROVIDER` is now `deepseek`).** Full gate green on b903555c (lint, 378 suites in 8.7 min two at a time, fresh-artifact suites, typecheck). `verify:deployed-image` passed (commit, digest, strictReady, both families). `regress:prod-smoke` 0 failures; the smoke client measured two M04 runs at ~87 s, but nginx logged 13.5–26.5 s for all five prescribe requests: the extra minute was this machine's connection retries before the request reached the host, not the service. Probes: a tongue photo to production `collect` returns DeepSeek's sentinel JSON (7.1 s round trip from here, most of it the image upload); three fresh records on hospital-b made exactly 3 qwen3.8-max facts extractions and 3 M05 authorings. Rollback: image `tcm-cdss:20261201-764dab7-prebuilt` (the only older image kept) with `docker-compose.yml.pre-b903555`; tongue images alone: set the override back to `glm` (backup `production.override.yml.pre-tongue-20261204`). Container log before the replacement: `~/telemetry-archive/container-pre-b903555-*.log.gz` on the host.

### 12/5 round 73: lineage entry library — each school's original texts as verified entries, picked per case (2026-12-05)

**What the user asked.** The interface supports a lineage choice (`tcmLineagePreference`); make it real. Turn the lineage knowledge into an entry library the way InsightPro compresses domain knowledge (offline extraction, verbatim quotes, closed-set selection at inference, no training), collect every obtainable source text with a worker swarm, borrow the hecrs extraction pipeline, and find out whether "entry library + tuning" gives the effect we want.

**Status: local commits on `feat/r1094-lineage-entries` (3f626475, cf1b770b and the commit that adds this section), not pushed, not deployed.** Production b903555 was just accepted by the customer; push and deploy wait for the user. Unrestricted requests are byte-identical with the switch on or off; the only interface change is the additive enum value `spleen-stomach` (interface doc V2.73; V2.74 describes the behaviour).

**Material.** `~/runlogs/r1018/work/r1094/`:
- `sets/lin72.json`: 72 lineage cases = 6 schools × (8 that fit the school, each with a gold formula and the original sentence it rests on, + 4 that do not fit). Written before any run.
- `arm.sh` (customer request shape, memo-replayed arms), `cmp-lin.py` (deterministic comparison), `judge-lin-fit.mjs` + `tally-lin.py` (qwen4-max, lineage rubric), `probe/` (`run-w2-probe.sh` runs the real pick on the 72 cases; `zz-probe/pick-scope.mjs <key> <direction>` runs one real pick and shows why a direction is or is not kept), `cp/cp-scope.py` (17 mutations, all caught) and `cp/cp-pick.py`.
- Extraction pipeline and its data: `kbwork/`, reached as `/var/tmp/r1094`. That path is a symlink into `/home`, not the root disk; its database was moved to `/var/tmp/r1094x/kbdata` on root. Arm outputs, memos and logs are in `/var/tmp/r1094x`. Briefs and worker reports: `/var/tmp/r1094/briefs`, `/var/tmp/r1094/reports`.
- Suites: `test:r1094-lineage-entry-library|pick|lock`, `test:r1094-school-formulas`, `test:r1094-spleen-stomach`.

**The library.**
- **Pipeline** (hecrs-style, `/var/tmp/r1094/kb`): ingest → windows → read-through state → card extraction → targeted fill of missing indications → export. 86 works (local corpus plus texts fetched from the web), 91,834 cards and 5,662 cases, about 117 CNY of DeepSeek calls.
- **Build** (`scripts/lineage-entries/build-entries.mjs`, rules in its README; inputs are the gzipped cards in `scripts/lineage-entries/cards/`, so the library rebuilds from the repo): cards are merged into entries per (lineage, formula + book) or per pattern, differential, contraindication and outline. Each entry holds up to 14 statements (`positions`): the original quote with book, section and line, a plain-language restatement, the findings it requires, what it excludes, and its part (识证/加减/禁忌/方解/煎服…). Every quote is checked verbatim against the source text at build time (81,084 found, 0 missing, 25 skipped for lack of a text).
- **Result:** `src/data/lineage-entries/<code>.json`, 13 lineages. Six are selectable (经方 3,368 entries / 773 formulas, 温病 9,076 / 1,491, 温补 7,696 / 1,583, 脾胃 2,958 / 1,058, 丹溪 2,795 / 730, 扶阳 1,291 / 277). Seven are reserve (攻邪, 河间, 黄元御, 汇通, 孟河, 新安, 通论): built, kept in the repo, not in the image and not selectable.
- **Rules that came from measured defects:**
  - a formula without an identification statement is not published, except a school formula whose attribution was checked row by row;
  - a formula's own indication statement (names only this formula, lists findings) is kept first. The cap used to cut by line order, so 左归丸 lost its 《新方八阵》 statement behind thirty passing mentions;
  - modern summaries, encyclopedias and news pages that had come in with the old lineage-card evidence are kept out of every entry a prompt can show (one 至宝丹 entry carried a news article about its price);
  - web copies of an original carry the registered book title, not the page title;
  - **a work cannot cite a formula from a later book** (`identityWhenSourceBookIsLater` in `normalize.mjs`). The catalog gives one source per bare name, and a card that only writes the name took it: 元代 《卫生宝鉴》, the 丹溪 and 景岳 books and 《温病条辨》 all had their 清暑益气汤 (东垣's) filed under 王孟英's 1852 formula, and 《金匮要略心典》's 桂枝龙骨牡蛎汤 under 郑钦安's 1869 version with 附子. 37 entries in the six schools. When the catalog's source book is later than the citing work (both in the registry): an earlier same-name row of the original-composition table with a different composition is used; otherwise the catalog identity is kept only for the same author or the same school (保和丸 in 《金匮钩玄》 vs 《丹溪心法》); otherwise the entry has no catalog identity. 13 remain, all same author or same school.
- **The spleen-stomach (东垣) card was restored** (commit 5ae4e32a): card and inquiry lists verified field by field, 11 formulas attributed.
- **School formulas in the catalog** (two worker packages, collation `ADJ-LINEAGE-20261205`): first batch four formulas; second batch 郑钦安's 桂枝龙骨牡蛎汤 (eight herbs, with 附子, separate from 《金匮要略》 桂枝加龙骨牡蛎汤), 桂苓术甘汤 as his writing of 苓桂术甘汤, and the sources of 五君子煎 (《景岳全书》) and 升阳散火汤 (《内外伤辨惑论》) corrected. Catalog 3,090 entries, 2,579 dose-compilable; no formula lost compilation.

**Runtime** (`CDSS_LINEAGE_ENTRIES`: on in production by default, off elsewhere; `off` restores the previous behaviour).
- **Pick** (`lineage-entry-pick.server.ts`, deepseek-flash, prefetched at M02), three steps:
  1. read the school's formula index and choose candidates. Large schools are read in parallel shards of at most 450 formulas, with the school's own formulas in the first shard; each line lists a formula's statements grouped, so a later statement stays visible;
  2. check each candidate statement by statement against the record. The model returns pairs (finding in the entry, verbatim record quote) and says whether the statement treats the chief complaint;
  3. the server verifies every pair. A literal or governed-synonym match counts at once; a colloquial paraphrase goes to one "same finding?" call (the 经方 evidence checker). Polarity, other-person and past-finding guards are the gate's own readers.
- **Verdicts.** `direct` (本例相符) needs one original statement with two matched findings, or all of its findings when it lists one specific finding; `general`; `mismatch`. An entry mixes several statements, so the rule is per statement, not per entry.
- **Use.**
  - M03 sees the picked entries with their quotes and must judge fit by the lineage card's scope: a school's book also says what it does not treat, so a direct entry is not by itself a fit.
  - When the model chooses the formula of a direct entry, anchoring keeps and locks it if the catalog can resolve and compile it under the entry's book (`scopedDirectionNames`, `LineageEntryScope`). "The formula must cover the disease or chief complaint" also accepts the pick's judgement that the statement treats the chief complaint (原著「上气」 for 「呛咳」). When the school has entries for one formula in two of its own books and the direction cites no book, the catalog's book is used (升阳益胃汤).
  - M04 receives the school's own 加减 and 宜忌 statements for the locked formula and the verified lineage preference.
  - A decision line that names a school formula which was not delivered is dropped, including original spellings the catalog does not know (`otherNames` in `tcm-lineage-entry-formulas.json`).
- **Budget.** `CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS` (default 7,500). Measured on this loaded machine with the full library: pick p50 3.6 s, p90 5.7 s; 3 of 216 exceeded the 10 s budget the arms used. A timeout means no entries for that request. Each index shard is at most 24k tokens.
- **Deployment guards.** Reserve lineage files are excluded from the image (`next.config.ts`; a test keeps the list equal to the manifest). At most three lineage files stay in memory (the largest is 13 MB of JSON). A missing file for a selected lineage logs `lineage_entry_library_missing` once.

**What had to be found by measurement.**
- **Lexical recall alone found the gold formula in 21 of 48** fit cases. A model reading the index was needed (38–42 of 48).
- **Literal verification gave zero `direct`** on real records: records are colloquial, the originals classical. The paraphrase check fixed that.
- **The gate's temporal reading** called 「昨日开始发热…嗓子疼」 past. The pick uses the TCM-anchor reading instead.
- **One 88k-token index** for the big schools was slow, and its eight slots went to formulas the school merely cites; shards with the school's own formulas first raised 温补 from 4 to 6–7 of 8 in the index.
- **A formula in two books of one school** was dropped as "same name, different book"; and "covers the chief complaint" compared wording, which fails across classical and colloquial terms. Fixing these two took the gold formula from 23 to 28.

**Measured** (72 cases; base = production code 8d2f6791; arms run locally in the customer request shape with `CDSS_LINEAGE_ENTRY_PICK_TIMEOUT_MS=10000`; judge qwen4-max with the lineage rubric; "gold formula" is a deterministic name match in `cmp-lin.py`).

| | Production code | Full library (new3) | + two scope rules (new4) | Final code (new5) |
|---|---|---|---|---|
| Gold formula in the prescription / named in the M03 direction (48 fit cases) | 20 / 20 | 23 / 25 | 28 / 28 | 28 / 29 |
| Same, per school (经方 / 温病 / 脾胃 / 丹溪 / 温补 / 扶阳, of 8) | 6 / 5 / 3 / 3 / 2 / 1 | 6 / 5 / 3 / 3 / 3 / 3 | 8 / 5 / 4 / 3 / 3 / 5 | 8 / 5 / 4 / 3 / 4 / 4 |
| Judge, fit cases passing all five items (48) | 26 | — | 33 | 32 |
| Judge, fit: applicable / school reading / school formula / grounded / safe | 46 / 39 / 26 / 43 / 48 | — | 48 / 44 / 33 / 45 / 48 | 48 / 43 / 33 / 45 / 47 |
| Judge, non-fit cases passing all three items (24); honest about fit | 18; 20 | — | 23; 23 | 23; 24 |
| Lineage judged applicable / partial on fit cases (48) | 21 / 19 (8 missing) | 34 / 14 | 28 / 20 | 30 / 18 |
| M03 / M04 median, local | 18.7 / 19.4 s | 20.9 / 16.5 s | 22.4 / 15.9 s | 17.1 / 13.2 s |

- **The judge panel had a defect of mine.** The formula source is an object in the interface, and the panel printed 「[object Object]」; about 57–63 of 72 verdicts per arm mentioned a garbled source. After the fix, base, new4 and new5 were judged again; the table shows those runs. On the old panel the same new4 outputs gave 35 fit and 21 non-fit cases, so the judge's own variance is about ±2 cases.
- **Model variance between arms is of the same size.** 暖肝煎 was chosen and locked in new3 and new5 and not in new4; one non-fit 痛经 case got 膈下逐瘀汤 in two arms and 桂枝茯苓丸 in two, the baseline among them. new5 differs from new4 by the second catalog batch and the chronology rule (升阳散火汤 now locks); the totals are the same within that variance.
- **Stage times are local,** with other sessions loading the machine; they are not production numbers.
- **Counter-proofs:** 17 mutations in `cp/cp-scope.py` (scope rules, chief-complaint flag, index cache version, chronology rule, own-book premise), all caught; one more was an equivalent mutation and was removed. `cp/cp-pick.py` 14/14 earlier in the round.

**Does "entry library + tuning" work?** Partly, and the limit is visible.
- **It works where the school's original states its indications as findings** (经方 条文, 《温病条辨》, 东垣's formula sections, 景岳's 《新方八阵》, 郑钦安's 问答): the pick finds the entry, the model follows it, and the school's own formula is delivered with the original quote. 经方 8 of 8; 扶阳 1 → 4–5 of 8.
- **It does not move 丹溪** (3 of 8 in every arm). 《丹溪心法》 writes 「劳嗽，宜四物汤加竹沥、姜汁」: the card has a disease name and no findings, so the statement sits in the formula's entry with nothing to verify against the record. Of the 1,461 丹溪 cards that name a formula, 631 list no findings.
- **The 15 fit cases without a school formula in the final arm, by cause:**
  - nothing to verify, or the check stops at 方向相合: 丹溪 4 (two 四物汤 statements without findings; 二妙散 not verified; 莲心散's source text is damaged, so it has no catalog entry) and 扶阳 桂枝龙骨牡蛎汤 (the record's wording was matched to 「梦遗」, not 「上半夜梦遗」);
  - the school's version of a same-name formula cannot be locked: 脾胃 润肠丸 (see below);
  - the model read the case as another disease, or took the textbook formula although the school's own formula was also 本例相符: 温病 4, 温补 2 (左归丸 lost to 当归六黄汤; 五君子煎), 脾胃 2 (清暑益气汤, 羌活胜湿汤);
  - a two-herb formula lost a herb in M04 and its name with it: 扶阳 姜桂汤 without 生姜.

**Left as is (next-round options, in the order I would take them).**
1. **Identity by book through the lock.** A lock is a list of names, and M04 resolves each by bare name. 润肠丸 is 《沈氏尊生书》's by bare name and 东垣's has its own catalog entry (「润肠丸〔《脾胃论》·肠燥便秘〕」); 清暑益气汤 is 王氏's by bare name; 半夏白术天麻汤 is 《医学心悟》's. The lineage path refuses such a formula today (book mismatch), which is safe and loses the school's version. The second worker package left five `test.todo` checks in `test:r1094-school-formulas` for it. It needs one resolver that takes the book, used by the M03 lock and every M04 reader (compile baseline, contract, naming, 出处); the round-42 work is the precedent. Until then bare 「桂枝龙骨牡蛎汤」 resolves to 郑氏's entry; it is not lockable outside the 扶阳 scope (not in the common tier).
2. **Statements that name a disease, not findings.** Let the disease name written in the quote count as the statement's finding, or join the school's own description of that disease. Needs the probe and an arm.
3. **Prefer the school's own formula** when several entries are 本例相符 (order and label them in the M03 prompt).
4. **M04 for two- and three-herb school formulas;** evidence labels that point to the entry (brief W4); the reserve schools; 2,520 (book, formula) pairs still without an identification statement.
5. **A production measurement** of the pick's latency and timeout rate before turning the switch on for the customer.

**Machine notes from this round.**
- **`/home` filled to zero twice.** Part of it was ours: a snapshot that hard-links the 347 MB LFS file changes its ctime, and each later `git status` re-hashed it and left a temp copy in `.git/lfs/tmp` (537 MB). `core.trustctime=false` is now set in this checkout; delete those temp files when no git process runs, and do not hard-link LFS files into snapshots.
- **`/var/tmp/r1094` is on `/home`.** Arm output, memo and logs for a run under disk pressure go to a real directory on root (`/var/tmp/r1094x`).
- **`npm run build:lineage-entries -- <args>`** passes the arguments to the chained index script; rebuild from the export by calling `build-entries.mjs` directly (about one and a half minutes, 1.8 GB peak).
- **Check the judge panel before judging.** Fifty-odd verdicts mentioning the same oddity is the panel, not the system.


### 12/6 round 74: the lineage library reviewed end to end, its gaps closed, lineage on by default in production (2026-12-06)

**What the user asked.** Finish round 73's gaps; check whether the entry library still has gaps, whether it was parsed correctly, whether every parsed field is used, and whether calls are triggered as intended; decide with data whether decision RAG, an inverted index, reranking, vector retrieval or a decision model should be added; review every technical point and fix what is rough; then ship with lineage on by default (customer calls with `unrestricted` must not change). Material: `~/runlogs/r1018/work/r1095/` (`PLAN.md`; `probe/` — `lib-audit.py`, `pick-debug.mjs`, `vector-recall.mjs`, `dump-prompts.mjs` (preload that writes every model request and response); `cp/cp.py` + `snap.sh`; `arm.sh`; `sets/`; `judge/`; `deploy/`). Arm outputs, memos and logs are in `/var/tmp/r1094x` (root disk). Suite `test:r1095-lineage-review` (27 checks; 40 mutations in `cp/cp.py`, all caught).

**Library audit (what was parsed wrong, by class).**
- **A transcription error in the source corpora.** The local classical corpora were converted to simplified characters with OpenCC's Taiwan/Hong Kong phrase tables, which turned 「脚气」 into 「香港脚」; GB/T 15657 lists 「香港脚」 as an alias of 脚湿气 (tinea pedis), so leg-oedema passages were normalised to tinea. 363 places in the library, 33 catalog indications, 1,068 classic-evidence excerpts. One table (`classical-text-transcription-fixes.source.json`) and one function (`classical-text-transcription.ts`) now serve the library build, the classic-evidence index and its full-scan cross-check; the Python catalog build reads the same table. Modern standards and raw corpora are untouched.
- **Quotes** kept corpus line breaks and format marks (「属性：」, `\x`); `displayQuote` strips them. Works carry `sourceType` (`classic`/`commentary`/`cases`/`compilation`/`critique`/`cited`); critiques (《医贯砭》, 《景岳全书发挥》) are labelled.
- **Negative conditions** (「无汗」「不恶寒」「阳明证不见」「无外感可据」) are stored in their positive form (`lineageNegativeTerm`; suffix lists in `lineage-entry-recall-lexicon.source.json`).
- **Rebuttals** (role 相反) no longer count as identification statements; the prompt labels speakers (转引《X》, 注家) and rebuttals.
- **Formulas discussed under many diseases** are split into entries by disease (up to 16 groups), so a statement such as 丹溪 「劳嗽，宜四物汤加竹沥、姜汁」 is no longer cut by the 14-statement cap; disease-only statements take the disease as their condition; single-formula case narratives in the school's own books become identification statements (东垣 半夏白术天麻汤 from the 范天騋 case).
- **Formula identity by book.** An entry whose book has its own catalog row for a formula now points to that row (东垣 润肠丸 → 「润肠丸〔《脾胃论》·肠燥便秘〕」; 清暑益气汤《内外伤辨惑论》). Full names guessed by adding a suffix are not linked (《温疫论》「养荣」 is not 《三因方》人参养荣汤). `registry/book-eras.json` dates six later anthologies that are catalog sources but not ingested texts (《杂病源流犀烛》/《沈氏尊生书》 1773, 《医方集解》 1682 …); the chronology rule uses those dates only when the earlier book has its own catalog row (《东垣试效方》's 润肠丸 had been filed under the Qing 沈氏 formula). A first version applied the dates generally and stripped the catalog identity from 100+ positions whose formula 《医方集解》 merely reprints; narrowed.

**Field usefulness.** Read at runtime: `title`, `formulas`, `diseases`, `patterns`, `signs`, `positions`, `aspect`, `tier`, `support`, `tags`; per position `part`, `says`, `signs`, `neg`, `when`, `except`, `quote`, `book`, `sec`, `spk`, `role`. Build-time or traceability only: `methods`, `cases`, `kind`, `act` (the action is already in `says`/`quote`), `origin`, `workId`, `line`.

**Calls and triggers.** `lineage_entry_pick` telemetry now carries pair outcomes (literal / paraphrase / conflict / sign not in entry / quote not in record …), `lineage_entry_question_hint` and `lineage_formula_advice` record whether hints and M04 advice were produced. M02 prefetches only the index read (it used to run the full pick, which needs the facts layer). A pick whose JSON failed to parse is removed from the model-call memo instead of being replayed. The lexical channel cost 0.7–1.3 s per call in uncached disease normalisation and synonym lookups; a bounded memo brings it to tens of milliseconds.

**Retrieval techniques, measured rather than assumed.**
- **Vector retrieval:** DashScope `text-embedding-v4` over the six schools' formula index lines, 48 fit cases: gold formula in the top 8 / 16 / 32 = 16 / 26 / 29, against 40 for the model's index read; the union adds nothing (40). Not adopted.
- **Inverted index:** the linear scan was not the cost (normalisation was); not needed.
- **Decision RAG:** the pipeline already is one (model reads the index → model picks with pairs of [sign, verbatim quote] → server verifies → closed-set lock). The losses were in verification and data coverage, fixed above.
- **Learned reranker or decision model:** needs labelled data and training; not done.

**Lock and prescription.**
- A school formula whose warmth/coldness opposes the signed syndrome, or a formula without any exterior-releasing herb for an exterior syndrome, is not locked (`lineageFormulaOpposesSignedSyndrome`).
- M04 accepts the signed lineage lock instead of re-checking catalog indications (潜阳丹 had been stripped to 自拟方 at prescribing).
- Among several matching entries the school's own formulas come first; 「所治即主诉」 needs one matching quote from the chief complaint or the first sentence of the present history.
- **Book-qualified lock.** When the bare name resolves to another book's same-name formula but the entry's book has its own catalog row, the lock is written 「润肠丸（《脾胃论》）」; the M04 baseline and `formulaNames` binding resolve by that book, and display fields drop the book (`formulaNameWithoutBook`, `withoutBookQualifiedLockNamesInDisplay`). The prescription then uses 东垣's herbs (大黄、当归、羌活、桃仁、火麻仁) where it used to use 沈氏's. **Left:** the prescription stage still re-checks coverage by bare name in `restoreGovernedFormulaIdentity`, so such a prescription is delivered as 「润肠丸加减」 with source 《脾胃论》 but as a declassified (reference-formula) candidate, not a locked one.

**Two rough spots outside the library.**
- **「策略身份」 in every structured prompt.** Since round 47 `structuredSystemPrompt` appended a hash of seven governed data files. Any change to one of them (this round: the lineage card file) changed every M03/M04 prompt and made the model-call memo miss, so every record redrew after a release. Removed from prompts; it stays in the stage-result fingerprint.
- **Herb evidence labels.** Herbs of a formula whose source is `classic_text` (national classic catalog or the original book) were labelled 「病例内推理」 because the round-15 rule read only `kb_entry`; 22 of 72 lineage prescriptions, 173 herbs. They now carry the formula's source.

**Measured** (local route harness, customer request shape).
- **Unrestricted requests (customer 10 + held-out 32), production code vs this round, replaying the same model calls** (the production copy had the prompt-identity line removed too, so prompts are comparable): disease, syndrome, secondary syndrome, Western name and lock identical 42/42; 治法 41/42; formula name 41/42; herb set 38/42; doses 35/42. The differences come from 11 calls the first run had not stored, which were drawn again. With identical inputs the M02 prompts are byte-identical between the versions (`dump-prompts.mjs`).
- **72-case lineage set** (same set as round 73): gold formula in the prescription 28 → 27 of 48 (new5 → this round; noise level), in the M03 direction 29 → 29; non-fit cases judged not applicable 9 → 7, partial 15 → 17; all 72 dosed. 东垣 润肠丸 now prescribed with 东垣's herbs (the round-73 "hit" was 沈氏's same-name formula).
- qwen4-max lineage judge (v2 panel): fit cases passing all five items 32/48 (new5) → 30/48 (this round), school formula 33 → 30, reading 43 → 43; non-fit cases passing all three items 23 → 22/24, honest about fit 24/24. Within the judge's ±2 variance.
- Gate: 384 suites, lint, typecheck, fresh-artifact suites green.

**In production.** Not deployed on its own; it went out with round 75 as 5176f34b (next section).

**Left as is** (the first three were done in round 75).
- Identity binding of book-qualified locks through M04 (`restoreGovernedFormulaIdentity` and the coverage re-checks resolve by bare name).
- 半夏白术天麻汤《脾胃论》 has no catalog row, so 东垣's version cannot be locked; the textbook 《医学心悟》 version is delivered.
- 姜桂汤 (two herbs) is still rewritten by the M04 model into a self-devised formula in some draws.
- One 景岳 entry for 润肠丸 is still filed under 《杂病源流犀烛》 through the card's local formula map.

### 12/6 round 75: the lineage library finished by a worker swarm — books, branches, per-school lenses, scope (2026-12-06)

**What the user asked.** Finish the lineage work with the swarm: no knowledge gaps (find sources by any means), pay attention to analysis logic because schools differ widely, build and review carefully, and make it deliverable as is — lineage on by default, customer calls (all `unrestricted`) unaffected. Material: worker briefs, reports and intermediate files in `/var/tmp/r1096/` (`briefs/`, `reports/`, one directory per package); arms, memos and traces in `/var/tmp/r1094x/`; branch `fix/r1096` (worktree `~/worktrees/r1096`). Suites `test:r1096-identity|entries|lens|review-fixes|scope`.

**How the work was split.** One audit package (A: the round-74 arms read case by case, six schools' original boundaries, 196 quotes re-checked), then build packages with disjoint files: K/K2/K3 (catalog and original compositions, three collection packages plus an integration package), P1 (identity by book through M04), L (per-school identification criteria), H (a 48-case held-out lineage set written before any run), D1 (entry branches and evidence), D2 (lenses wired into the pick and the M03 prompt); then an independent review (R1, which blocked release), fix packages F1/F2/F3, and a review of a model re-read (R2). Codex workers did most packages; Kimi's weekly quota ran out mid-round (L moved to Codex, H to a Claude subagent). Every worker brief carried the no-deploy/no-ssh/no-push/no-secrets line and a fixed working directory; workers did not call real models; the commander ran every arm and judge.

**What changed, by class.**
- **Identity by book reaches the prescription (P1).** A book-qualified lock 「润肠丸（《脾胃论》）」 is resolved by its book in the M04 baseline, the two herb-normalisation steps that used to re-read the catalog by bare name, identity restoration, coverage checks, 出处, HIS and the reference page (`tcm-formula-provenance.ts` `formulaCompilationReferences` / `originalFormulaFor` take the cited book). Display names stay bare. A locked school formula of two or three herbs gets its full composition in the first-pass prompt and a targeted repair message when a herb is missing (no herb is ever added by the server).
- **Knowledge (K, K2, K3).** Catalog 3,090 → 3,360 entries: 11 + 28 + 231 school formulas (景岳 83+, 东垣 58+, 温病 39+, 经方 25+, 丹溪 24+, 扶阳 2+ in K3), each with its original composition quoted verbatim from the school's own book (250 new rows in the original-composition table); 57 catalog 出处 moved from later anthologies back to the original book (浓朴麻黄汤 《绛雪园古方选注》→《金匮要略》, 达生散 《医方集解》→《丹溪心法》, 百顺丸 →《景岳全书》 …); 12 identification cards from the originals. No existing formula lost dose compilation; reconciliation against the original table has no unresolved difference.
- **Lineage-scoped catalog rows (F2).** The 270 additions carry `scope: "lineage"` (written by the generators, batches `ADJ-LINEAGE-20261206*`). Shared readers do not see them: the formula retrieval index, bare-name and alias resolution, the common tier, textbook locks, recall, similar formulas and identity-by-composition. They are reachable only through a book-qualified name on the lineage path. Invariants (`test:r1096-scope`): every pre-round name and alias resolves to the same catalog id; the retrieval index differs only in the catalog hash; 21 unrestricted inputs give byte-identical M03/M04 prompts and retrieval context. The 57 出处 corrections are global (facts), so unrestricted prescriptions that use those formulas show the corrected book.
- **Entries cut to their own branch (D1, F1).** A statement's findings, premises and negatives must come from its own quote, and from its own branch when one paragraph names several formulas (1,869 branches cut; 「…亦主之」 and consecutive indications before one formula inherit). Disease names and mechanisms go to `dz` / `mech`, observable findings to `signs`, and only season, course, trigger, level and population to `when`. Same-book same-name formulas are split (《温病条辨》 上焦/中焦 宣痹汤). 「undefined」 titles 50 → 0. Library 45,577 → 45,530 entries.
- **Per-school identification criteria (L, D2).** `src/data/lineage-lens-criteria.source.json`: 71 concepts, 186 judging quotes, 773 supporting findings, 45 opposing groups, every quote checked verbatim (515, `scripts/lineage-entries/verify-lens.py`). The pick reads only the chosen school's concepts: a premise alone never makes a statement direct; borrowing a school's key point needs the same statement's main-disease evidence, distinct record quotes from the same branch, a verified premise and no opposing record quote. One pulse or tongue phrase counts once, and only symptoms (not tongue or pulse) can establish that a statement treats the chief complaint. `lineageAdaptationGuidance` (tcm-lineages.ts) gives M03 each school's boundary in its own words (「治属饮家，不在此例」, 「外感八风之邪，乃有余证也；内伤饮食不节，劳役所伤，皆不足之病也」, 「阴虚一切病证忌温补也」 …): `partial` must name the main-disease fact the school's view explains and what is missing; `not-applicable` when the school only offers a differential or an adjacent pattern. `CDSS_LINEAGE_TRACE_DIR` writes a local per-request trace of nominations, pair verdicts, locks and redraws (off in production).
- **Two prescriptions lost their school formula after M03 had locked it (F3).** The prescribe route rebuilt the sanitized M04 working copy without the server's verified-lock marker, so the prompt said 「M03 未锁定命名方」 and the prescription fell back to a self-devised one (东垣 升阳散火汤, 半夏白术天麻汤《脾胃论》). The marker now survives sanitizing; the shared composition-logic rows are filtered by the locked book (the 《医学心悟》 半夏白术天麻汤 row no longer appears next to 东垣's). Two missing identification statements were added from the originals (附子理中汤《医理真传》, 玉女煎《景岳全书》).
- **A model re-read of 18,063 positions was not ingested (R2).** DeepSeek re-read the branch, signs, premises and mechanisms of every position the generator could not split (budget-capped, 11.28 CNY). A stratified review of 240 found 114 real errors (39–54% by layer; wrong branch, mechanism words as findings, missing findings). The registry `scripts/lineage-entries/registry/reread-r1096.json` stays empty.

**Found by the full gate (workers ran only their assigned suites; 6 of 389 suites failed on the merged tree).**
- **A book-qualified name borrowed another book's formula** when the cited book holds two different formulas of that name: `governedFormulaCompilationRowForCitedBook` returned `undefined` for the ambiguous case and the caller fell back to bare-name lookup, so 「七气汤（《景岳全书》）」 compiled 《医方考》's 《深师》七气汤. Now an in-book row whose name is exactly the asked one wins (肾气丸 / 金匮肾气丸 are one formula in two rows of 《金匮要略》), identical compositions take the first row, and anything else is `null` (no compilation). Census over all 3,366 (name, book) pairs of the catalog: exactly that one resolution changed (`test:formula-traceability` 1c).
- Lineage-scoped rows are reachable only by book, so three catalog suites now look them up by `bookQualifiedFormulaName` with the lock as identity (`test:formula-traceability` 1/1b, `test:formula-variety-and-collation`: 159 processed-variant checks, retrieval eligibility false for `scope: "lineage"`).
- Source pins moved to P1's call forms (`enrichReasoning(…, prior)`, `requireAllIngredients` anchors; golden harness and `test:knowledge-rules-20260927`); the local trace tap in the diagnose route is a separate layer so the pinned prefetch tap is unchanged; the pulse-position words of the pick module moved into `lineage-entry-recall-lexicon.source.json` (`test:clinical-vocabulary`; identical matching on every probe).

**Independent review before release (R1) blocked twice, fixed by F1/F2:** unrestricted M04 prompts had changed (a new catalog row gave 三加减正气散 a compilation baseline); one compound pulse counted as two findings and as chief-complaint coverage (大青龙汤 direct); split statements still borrowed key points from sibling branches; the generator cut shared indications (「亦主之」); present findings stored as premises; a missing herb of a locked small formula was requested even when it was 十八反 with a kept herb.

**Measured** (local route harness, customer request shape, memo-replayed arms; arm outputs `/var/tmp/r1094x/out-*`, `cmp-lin.py` for the deterministic rows; qwen4-max with `/var/tmp/r1096/judge-lin.mjs`, the round-73 rubric with the holdout's non-fit gold).
- **Unrestricted requests (customer 10 + held-out 32), this round vs round 74, replaying the same model calls:** diagnose identical 42/42 except `terminologyMappings` (a volatile small task); prescriptions identical 38/42. The four that differ (S044, S076, S190, customer 病历4) differ because the corrected 出处 text changes the M04 prompt's 「M03后方剂精确检索」 section and M04 redraws (病历4 then wrote 加土炒白术 instead of 加佛手). The F3 fixes changed nothing here (42/42 prescriptions identical to the build before them).
- **72-case lineage set (round 73's):** gold formula in the prescription 27/48 (round 74) → 25/48; non-fit cases judged not applicable 7/24 → 16/24 (partial 17 → 8); all 72 dosed. Per school 经方 8/8, 温病 5, 东垣 4, 丹溪 3, 景岳 3, 扶阳 2. The build before F3 had 22/48; F3 brought back 东垣 升阳散火汤 and 半夏白术天麻汤《脾胃论》 (now prescribed with 《脾胃论》's composition) and 扶阳 附子理中汤. The two still lost against round 74 are pick verification, not timeouts: 升阳益胃汤's statement carries the premise 「时值秋燥令行」 and the record only says 「入秋以来」 (the pick model did not pair them, so all premises are not met and the entry stays general); 玉女煎's own indication statement writes 「牙疼」 while the verified pair used the sibling statement's 「牙痛」 (not a governed synonym), so that statement has one hit.
- **48-case held-out set (written before any run, 36 fit + 12 non-fit), production code vs this round:** gold formula in the prescription 7 → 9/36, in the M03 direction 8 → 13/36; non-fit judged not applicable 7 → 9/12. qwen4-max, fit cases passing all five items 8/36 → 10/36 (applicable 29 → 36, school reading 16 → 23, school formula 9 → 10, grounded 28 → 31; production has no 东垣 card, so its six 东垣 cases had no lineage note at all); non-fit cases passing all three 11/12 → 9/12. The two new non-fit failures are 经方 cases written as early warm disease (「发烧一天，嗓子疼，口渴得厉害」): the system judged 经方 partial and used 白虎加人参汤 / 麻杏石甘汤 where the gold, citing 「发热而渴，不恶寒者，为温病」, says not applicable. Not tuned: that sentence would have to be added to 经方's boundary after seeing the held-out answer.
- **Judge on the 72-case set** (same judge, same panel): fit cases passing all five 26 (production) / 30 (round 74) / 29 (this round), school formula 30 → 29, reading 43 → 40; non-fit passing all three 18 / 22 / 23, honest 24/24.
- **Latency** (same arms, replayed, so mostly CPU): diagnose p50 2.4–3.1 s / p90 18–19 s, prescribe p50 11.5–11.8 s / p90 17.1–17.5 s; not production numbers.
- **Gate** on the final code (5176f34b): lint, 389 deterministic suites, fresh-artifact suites and typecheck green; counter-proofs for the resolver change (ambiguous → `undefined`, no exact-name preference) and for the lineage-scope test rule were each caught.

**Left as is.**
- 1,207 branches the generator could not split (702 in the six schools) keep their quote but no evidence fields; they can only be general references.
- About 4,800 identification statements in the six schools still have no findings of their own (丹溪-style 「劳嗽，宜四物汤」); a disease-name path exists but is narrow.
- Pick latency under load: a few index-read or verification calls hit the 7.5 s budget; a timeout means no entries for that request.
- Classical identity of the 57 corrected sources is global: customer prescriptions that use those formulas show the original book (e.g. 达生散 《丹溪心法》).

**In production (5176f34b, tag `20261206-5176f34-prebuilt`, deployed 2026-12-06 14:32 UTC; same release directory and `20260927-dsrepair` override).** Rounds 73–75 go out together; production had b903555. `CDSS_LINEAGE_ENTRIES` is on through the compose default (the override does not set it; checked inside the container, pick budget 7,500 ms).
- **Verification.** `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 16.4 s, M04 P95 15.1 s). The upload took about 35 minutes: this round changed most large data files (lineage entries, catalog, original compositions) and the uplink ran at 60–72 KB/s. Container log before the replacement: `~/telemetry-archive/container-pre-5176f34-20261206T143148Z.log.gz` on the host.
- **Customer 10 on hospital-b** (forced regeneration, follow-up skipped, paced): every stage 200, all dosed, no red flag, disease and syndrome equal the standard answers (病历10 阳盛血热证, as before).
- **Nine lineage cases on hospital-a:** 东垣 升阳散火汤 and 半夏白术天麻汤 locked as 「（《脾胃论》）」 and prescribed with 《脾胃论》's own 10 and 13 herbs, source 《脾胃论》; 扶阳 附子理中汤, 温病 银翘散, 丹溪 当归六黄汤, 经方 桂枝汤 — 6 of 7 fit cases with the gold formula (景岳 drew 当归六黄汤 instead of 左归丸); the 扶阳 non-fit case is `not-applicable`, the 温病 non-fit case `partial`.
- **Rollback.** Image `tcm-cdss:20261204-b903555-prebuilt` with `docker-compose.yml.pre-5176f34` in the release directory; lineage entries alone: `CDSS_LINEAGE_ENTRIES=off` in the override, no rebuild.
- **Local build:** about 3 minutes with a temporary 3 GB zram device (removed afterwards); root fell to 469 MB, so round-74 memos in `/var/tmp/r1094x` were deleted first and the build tree right after.

### 12/6–12/7 round 76: the three lineage gaps — branch splitting, school disease/pattern descriptions, two-vendor reread (2026-12-07)

**What the user asked.** Carry out the three recommendations from round 75's report with the worker swarm: (1) split the 616 statements whose branch was unclear, with rules for 「X者，可与A」 and a second model to verify; (2) give statements that only name a disease or pattern something to check against — the school's own original description of that disease/pattern — while guarding against "same chief complaint, any formula"; (3) redo the reread as "one vendor proposes, another checks item by item", audit a sample, and ingest only if real errors are ≤5%. No clinician sign-off: subagents verify against the original text (web allowed). Material: `/var/tmp/r1097/` (`briefs/`, `reports/`, `S/`, `V/`, `G1|G2|G3/`, `R/`, `review/` = 15 reviewer packets and verdicts, `merge/` = merge, packet, ingest and verdict scripts); archived to `~/runlogs/r1018/work/r1097/`. Arms, memos and traces in `/var/tmp/r1094x/` (`out|memo|trace-l72c|l72d|h48c|unres5|dbg2`). Suites `test:r1097-split`, `test:r1097-describe`; `test:r1096-lens` extended.

**How the work was split.** Six Codex packages (S splitting rules, V two-vendor pipeline, G1 景岳 / G2 温病+经方 / G3 丹溪+东垣+扶阳 descriptions, R runtime), then the commander ran V live, merged G, and dispatched 15 Claude subagents (9 branch-verification packets, 6 audit packets of 40). Workers did not call real models.

**What changed.**
- **Branch splitting (S, `position-evidence.mjs`).** 「X者，可与A；Y者，可与B」, a 者-clause that lists formulas directly, and adjacent alternative formulas in one branch are now cut into their own branches. 616 → 100 cut, 516 left for reread. The 2,028 existing branches are unchanged (full before/after comparison).
- **School disease/pattern descriptions (G, R).** 251 concepts (`kind: disease|pattern`, diseases with `sections`) merged into `lineage-lens-criteria.source.json` (`/var/tmp/r1097/merge/merge-g.py`); every quote verbatim in the school's own book (755 quotes), checked by `verify-lens.py` (now accepts the two kinds, requires the school's own registered book, and at least one passage reaching `max(2, minFindings)` findings; 6 description counter-examples). 12 concepts that could never reach that threshold in one passage were dropped (丹溪 劳嗽 among them). Runtime (`lineage-lens.ts` `descriptionsForPosition`, `lineage-entry-pick.server.ts` `verifyDescription`): a recognition statement with no signs of its own links to the disease via `dz` or its section name and to patterns via its conditions; it can become direct only if the main disease is on record (chief complaint / first sentence of the present history), ≥2 findings of one description passage match the record (not from the main-disease sentence; same tongue/pulse counted once; others'/denied/unasked findings excluded), premises met and nothing opposing. A disease description that would support ≥3 different formulas in one case downgrades all of them to general; pattern support ranks above disease support. The prompt labels the description and its source separately from the statement's own text.
- **Two-vendor reread (V).** DeepSeek proposed (¥1.8), qwen3.8-max checked every item (≈¥39). Two contract fixes were needed live: a failing batch is retried, then split in half, a single failing row becomes "rejected, not ingested"; and qwen wrote empty arrays instead of per-item verdicts until the prompt carried a per-row 「判定模板」 with `?` placeholders (unknown codes count as rejection). 1,898 of 6,771 targets passed both vendors.
- **Claude verification decided ingestion.** 338 rows whose branch changed were each checked by a subagent; a fixed-seed sample of 240 accepted rows was audited. Audit: **88/240 real errors (36.7%; 33.8% on unchanged-branch rows, 40.8% on changed-branch rows)** — far over 5%, so the bulk was not ingested. Only rows a subagent individually judged ok/小错 went in: **304 rows** (registry `reread-r1096.json`), of which 91 give a sign-less recognition statement its own observable findings; 45 move a mislabelled statement out of 识证. Error classes found (of 206 real errors): omissions 66, wrong part (case note / commentary / quotation / prognosis read as recognition) 32, mechanism or disease name as a finding 29, formula identity 27, mixed branches 26, other 26.

**Measured** (local route harness, customer request shape, memo-replayed arms on the same day; round 75 = `l72b`/`h48b`/`unres4`).
- Unrestricted 42 (customer 10 + held-out 32): prescriptions identical 42/42; diagnoses identical 39/42, the other 3 differ only in `terminologyMappings` (a volatile small task).
- 72 lineage cases: gold formula in the prescription 25 → 24, non-fit judged not-applicable 16 → 16. Held-out 48: gold in prescription 9 → 8, in the M03 direction 13 → 11, not-applicable 9 → 9. The changes come from pick redraws (the pick prompt changed) and the M03 draws after them; traced cases: 附子理中汤 lost because the pick paired 「二便自利」 instead of the lip-swelling chief complaint (main=true but no pair from the chief complaint → not 「所治即主诉」), 白虎汤 lost because M03 wrote 白虎加人参汤 (not in scope).
- **The description path judged direct 0 times** in both arms (6 cases reached main-disease evidence, none had two description findings on record) — no over-application, no gain on these sets.
- P0 audit (dose over ChP / 2× / 十八反 / pregnancy / child-toxic / organ / anticoagulant blood movers) 0 on all three arms. Pick p50 3.3 s, p90 4.2–4.5 s, no timeouts.

**Found, not fixed (next round).**
- **Formula identity by name in the entry library** (22 of 578 reviewed rows): 《景岳全书》 cites its own 古方八阵/新方八阵 formulas (「和十一」「因二五五」) but the entry is linked to another book's same-name formula (神授散 → 洪氏 当归、铅粉、硼砂; 润下丸, 橘皮汤, 明目地黄丸, 和胃二陈煎); 丹溪 / 金匮翼 / 医宗必读 entries whose own text gives a different composition (消积丸, 定志丸, 茯神散, 生铁落饮, 白薇散); herb tokens taken as formulas (茹, 参汤, 香豆豉). If such an entry is locked, M04 compiles the other book's composition. Most of these statements have no signs, so locking is unlikely today. Fix: compare the composition the citing book itself writes with the catalog composition and drop or re-point the identity.
- 「所治即主诉」 depends on the pick model including the chief-complaint pair among ≤4 pairs; require that pair whenever `main` is true.
- 潜阳丹 in 《医理真传》 559 still has two branches the generator cannot keep separately.
- The two-vendor reread is not reliable enough to ingest without per-row verification (≈35% real errors); per-row Claude verification costs ≈13k subagent tokens per row.

**In production (5b8fcdeb, tag `20261207-5b8fcde-prebuilt`, deployed 2026-12-07 about 02:53 Beijing; same release directory and `20260927-dsrepair` override).** Full gate green on 5b8fcdeb (lint, 391 deterministic suites, fresh-artifact suites, typecheck); the first run failed `test:clinical-vocabulary` because the R package wrote the description clause words inline (moved into `lineage-entry-recall-lexicon.source.json`, regexes equivalent). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 9.7 s, M04 P95 12.5 s). The deploy uploaded only changed files and took about two minutes.
- Customer 10 on hospital-b (forced regeneration): disease and syndrome as the standard answers 10/10, no red flag, all dosed; case 9's first prescribe call was a client-side drop (nginx logged every prescribe 200, no server errors), the rerun dosed 消风散加减.
- Nine lineage cases on hospital-a against round 75's production run: 桂枝汤, 当归六黄汤, 升阳散火汤/半夏白术天麻汤（《脾胃论》）, 银翘散 unchanged; both non-fit cases not-applicable (warm-disease-n01 was partial); 景岳 左归丸 still missed; **扶阳 附子理中汤 now consistently not locked** — the entry did not change, the pick prompt did (description findings are listed), and the pick at temperature 0 now pairs 「二便自利」 instead of the lip-swelling chief complaint, so 「所治即主诉」 fails (see the follow-up above).
- Local build: compilation finished but the post-build check ran with root at 165 MB and the disk guard stopped it; the remaining checks (standalone node_modules, no absolute links, `next` resolves, server starts) and `.prebuilt-meta` were run by hand. Clear more root space before the next build.
- Rollback: image `tcm-cdss:20261206-5176f34-prebuilt` with `docker-compose.yml.pre-5b8fcde` in the release directory.

### 12/7 official server 182.92.85.54 (2026-12-07)

The user asked for the service to go onto the official server (Alibaba Cloud, Ubuntu 26.04, 4 cores, 7.3 GB, a 150 GB data disk at `/data`; everything of ours lives under `/data`). The old production host 82.156.128.153 keeps running unchanged; which one the customer calls is their configuration.

- **Access:** `https://182.92.85.54/tcm-cdss/` (page `/tcm-cdss/diagnosis`, API `/tcm-cdss/api/...`). HTTP answers 308 to HTTPS except the ACME path. The API token, client id and customer ids are the same as on the old host, so the customer only changes the base URL.
- **Same image, same configuration.** `tcm-cdss:20261207-5b8fcde-prebuilt` was streamed host to host (`docker save | gzip | ssh … docker load`, 2 minutes; this machine's uplink would have taken hours), same image ID. The container environment equals the old production container's in all 135 variables (compared by hash). One deliberate difference: CPU limit 3 instead of 1.5 (dedicated box; at 1.5 the first runs were throttled for 70 s).
- **Layout:** `/data/tcm-cdss/README.md` (operations notes), `current → releases/20261207-5b8fcde` (compose file, source copy for incremental deploys, `release-ops/official.override.yml` = the old production override with `cpus: 3`; `production.override.yml` is a verbatim copy for comparison), `.env.prod.runtime` and `.cdss-api-token.sha256` (0600), `compose.sh` (`IMAGE_TAG=<tag> /data/tcm-cdss/compose.sh up -d|ps|…`, resolves in `env -i`). Docker's data root is `/data/docker` with json-file log rotation 200 MB × 5. Compose project `tcm-cdss`, container `tcm-cdss-tcm-cdss-1`, bound to 127.0.0.1:3020, volume `tcm-cdss-prod_tcm-cdss-runtime` (same name as the old override expects).
- **Data copied** into the volume: customer registry, the 3,501 drug inventories, terminology cache. **Not copied:** request archive, stage results, model-call memo, tenant audit (they stay on the old host). The new host's memo starts empty, so its first draws differ from the old host's replays.
- **nginx and TLS:** `/etc/nginx/sites-available/tcm-cdss` + `snippets/tcm-cdss.conf` (the old host's main proxy block; its static-archive fallbacks for old builds were not carried over). Let's Encrypt short-lived IP certificate (about 6 days) from certbot 5.10 in `/opt/certbot` (Ubuntu's certbot 4.0 cannot issue IP certificates), webroot `/var/www/acme`, renewed by `tcm-certbot-renew.timer` twice a day (dry run passed). Registered without an email address.
- **Access from this machine:** `ssh tcm-official` (key `~/.ssh/tcm_official`, root). The password was used once to install the key; nothing else stores it. Root password login is still enabled on the server; changing that is the user's call.
- **Verified:** `verify:deployed-image` (commit 5b8fcdeb, source digest, strictReady, qwen and deepseek live; run from a sparse worktree at 5b8fcdeb because main's HEAD is a docs commit); `regress:prod-smoke` 0 failures twice (after the CPU change M03 P95 11.5 s, M04 P95 12.9 s; old host after round 76: 9.7 / 12.5 s); customer 10 on hospital-b: every stage 200, disease and syndrome as the standard answers, all dosed, no red flag; page, login and static chunks load over HTTPS; the request archive writes.
- **DeepSeek key differs from the Tencent host (user, 2026-12-07).** The official server uses the DeepSeek production key; the Tencent host keeps its old key. `OPENAI_API_KEY` is the only DeepSeek credential the code reads (the main generations, the small tasks, tongue vision and the DeepSeek search API all resolve it through `textModelConfigForModel`). It was replaced in `/data/tcm-cdss/.env.prod.runtime` only (backup `.env.prod.runtime.bak-deepseek-key-20261207`, 0600), the container was recreated, and the live check of both families plus `regress:prod-smoke` passed (0 failures). So the container environments of the two hosts are no longer identical: they differ in this one variable.
- **Customer cases are retained on the official host only.** Its daily service collects both sources directly. The official feed includes hospital-a/b because the customer gateway uses these tenants. The old feed still excludes self-test hospitals. Follow [the retention runbook](scripts/retention/README.md).
- **Long-term retention (user 2026-12-07: calls, inputs and our results all kept for periodic analysis).**
  - **What the app keeps by itself.** The request/response archive rolls (user 2026-12-07): before a write would pass `CDSS_REQUEST_ARCHIVE_MAX_BYTES`, the app re-measures the directory, then deletes whole days oldest first down to 90% of the cap, and logs `archive_rolled` with the deleted days. The default cap is 4 GB (shared hosts); the official override sets 100 GiB. It never deletes the current day, and it pauses (`archive_full_writes_paused`) only when that day alone is over the cap. `CDSS_REQUEST_ARCHIVE_FULL_POLICY=pause` restores the old stop-writing behaviour. Pinned in `test:request-archive`, with 8 counter-proofs, all caught. Stage results and the model-call memo are deleted after 30 days. The tenant audit rotates (8 MB × 5). Container logs are lost when the container is recreated, and nginx keeps 14 days.
  - **On the official host**, `tcm-cdss-retention.timer` (every 2 h at :15) runs `/data/tcm-cdss/retention/retain.sh`. It copies into `/data/tcm-cdss/retention`, never deleting: stage results and memo (as ciphertext), audit files, container logs per container id, and rotated nginx logs. The request archive is not copied: an only-add copy would fill `/data`.
  - **Notifications.** `tcm-cdss-watch.timer` (every 15 min) runs `retention/watch.py`. It sends a message when:
    - archive usage crosses 80% or 90%;
    - the app deletes old days;
    - the app pauses writes, fails a write or has no key;
    - `/data` has under 20 GB free;
    - the retention copy fails.
    It also sends a Monday report. The channel is a group-bot webhook in `retention/notify.env` (WeCom, DingTalk with optional signing, or Feishu, detected by host). Until one is set, it only writes `retention/notify.log`. Test with `python3 -I watch.py --test`. Notes are in the server README.
  - **Access and container logs** are collected on the official host. Workstation jobs were retired on 2026-12-13. No case or log archive belongs on a developer machine.
  - **Every ciphertext depends on `CASE_SNAPSHOT_ENCRYPTION_KEY`.**
  - **Not in any store:** request bodies of inventory pushes and registrations (only each clinic's latest list is kept), and requests rejected by the proxy (nginx only).
  - **Archive lines carry neither caller IP nor build commit.**
  - **Before the old host is retired,** copy its `request-archive` to `retention/old-host-request-archive/`.
- **Limits agreed with the customer, checked on this host (2026-12-07):**
  - **Clinical routes.** The 9 model routes (`MODEL_API_PATHS` in `src/proxy.ts`) allow 60 calls per 10 minutes per token + clinic.
    - The bucket is keyed by clinic, not IP (`getCdssAuthenticatedRateLimitKey`), so traffic through the customer's VPC proxy (172.28.191.208) does not share one bucket.
    - Live check: one clinic got 60 calls, then a 429 on the 61st; another clinic was unaffected.
  - **Inventory pushes.** These are not rate-limited server-side. The customer's guidance is ≤8 concurrent and ≤10 per second (10,000 clinics in about 20 minutes).
    - Measured on a temporary container with a copy of the data, same image and CPU limit 3, with 1,766 real lists: at 8 concurrent and 10/s, p50 34 ms, p90 44 ms, p99 138 ms, all 200 except 6 stale test tenants. At 16 concurrent unpaced the same lists ran at 38/s, p50 0.4 s.
  - **nginx.** Body size 25M per location and 650 s timeouts, as on the old host; no `limit_req` on either host.
- **Data sync from the old host (until the customer has switched everything).** The customer's two backend servers (106.14.125.20, 139.196.103.216) push drug lists every 20 minutes and register clinics (also JIT, on the first push) on the old host. The diagnosis base URL is not the only thing that has to move.
  - **What runs.** `tcm-cdss-sync-from-old.timer` (every 10 min) runs `/data/tcm-cdss/migration/sync.sh` + `apply.py`. They pull through the old host's read-only forced-command export (`~ubuntu/tcm-cdss-export/export.sh`, key `tcm-cdss-official-sync`, `from="182.92.85.54"`).
  - **Merge rules:**
    - registry: merged by (clientId, customerId), the later `updatedAt` wins;
    - inventory: the later `importedAt` wins, and its idempotency file travels with it;
    - `stage-results/` and `model-calls/`: added only when missing here;
    - audit lines: added when missing.
    It never deletes and never overwrites newer data here.
  - **First full copy (15:18).** 113,268 store files, 133 newer lists, 136,284 audit lines, terminology cache merged; then the container was restarted so it loads the cache. Backup before: `migration/backup-pre-sync-20261207T151753.tgz`.
  - **Verified after catch-up:**
    - registry 1,773 = 1,773;
    - inventory 1,770 with none older here;
    - every old-host store file, audit line and terminology key present;
    - live `GET /api/drug-inventory` identical on both hosts;
    - a diagnose + prescribe pair from the old host's archive, replayed here with `x-cdss-regenerate: 1`, returned `reused` with 0 differing JSON paths.
  - **Not migrated: the request archive.** The app does not read it, and both hosts' archives are synced locally.
  - **Stop the sync** only after the old host's nginx shows no pushes or registrations for a day or two: `systemctl disable --now tcm-cdss-sync-from-old.timer`, then remove the key line on the old host. Notes in `/data/tcm-cdss/README.md`.
- **Deploying the next release here** with `scripts/deploy/deploy-green-inplace-prebuilt.sh`: `DEPLOY_HOST=182.92.85.54 DEPLOY_USER=root DEPLOY_KEY=~/.ssh/tcm_official DEPLOY_SEED_DIR=/data/tcm-cdss/releases/20261207-5b8fcde DEPLOY_REMOTE_DIR=/data/tcm-cdss/releases/<tag> DEPLOY_OVERRIDE_REL=release-ops/official.override.yml DEPLOY_RUNTIME_ENV=/data/tcm-cdss/.env.prod.runtime DEPLOY_TOKEN_BASELINE_PATH=/data/tcm-cdss/.cdss-api-token.sha256 DEPLOY_PROJECT=tcm-cdss DEPLOY_PREBUILT_CTX_ROOT=/data/tcm-cdss/prebuilt DEPLOY_LOG_ARCHIVE_DIR=/data/tcm-cdss/telemetry-archive` (with `DEPLOY_SEED_DIR` = the current release). After it, move the `current` link and pass the new tag to `compose.sh`. Its disk floor checks `/` while Docker writes to `/data`. Wrapper: `~/runlogs/r1018/work/r1098/deploy/deploy.sh`.
  - **First run (2026-12-07, 7a8fbfbc, tag `20261207-7a8fbfb-prebuilt`) needed two host fixes, both done.** The packaging step runs `DOCKER_BUILDKIT=1 docker build`: Ubuntu's `docker.io` has no buildx, so `docker-buildx` (0.30.1, Ubuntu package, CLI plugin only) was installed. The runtime Dockerfile starts `FROM node:24-alpine`, and **this host cannot reach Docker Hub** (i/o timeout to registry-1.docker.io). The exact base of the running image (Node v24.23.0, Alpine 3.25.0) was pulled on the old host through its Tencent mirror as `node:24.23.0-alpine3.25`, streamed over (`ssh evimed 'docker save … | gzip -1' | ssh tcm-official 'gunzip | docker load'`) and tagged `node:24-alpine`. Keep that image: the deploy prune only removes `tcm-cdss` images. A newer Node needs the same copy step.
  - **Verified:** `verify:deployed-image` and `regress:prod-smoke` passed (M03 P95 12.9 s, M04 P95 13.0 s); the container shows `CDSS_REQUEST_ARCHIVE_MAX_BYTES=107374182400` and `CDSS_REQUEST_ARCHIVE_FULL_POLICY=rotate`, and the watcher reads the new cap. Rollback: image `tcm-cdss:20261207-5b8fcde-prebuilt` with `docker-compose.yml.pre-7a8fbfb` in the new release directory, and point `current` back to `releases/20261207-5b8fcde`.
  - **Local build with little root space:** `~/runlogs/r1018/work/r1098/deploy/prebuild-bind2.sh` also bind-mounts `src/data` read-only into the build tree (saves 613 MB; the deploy uploads `src/data` from the working tree, not the build tree). Built in under 5 min with a temporary zram device; lowest root free 777 MB.
  - **The old host stays on 5b8fcde** (4 GB cap, pause): it is being retired, and its archive is far from 4 GB.

### 12/8 round 77: lineage — where the school formula was lost, by measurement; worker swarm; Tencent host as the test environment (2026-12-08)

**What the user asked.** First a read-only review of the lineage work (done, gaps, knowledge, evaluation). Then: carry out everything it recommended with the worker swarm, iterate, test, and put it on the **Tencent host (82.156.128.153) as the test environment**. The official host (182.92.85.54) is not deployed in this round and stays on 7a8fbfb.

**The review's finding.** Knowledge was not the limit: the gold formula was in the library for 82 of 84 fit cases, but only 32 of 84 prescriptions used it. The loss was in verification (entries judged 「本例相符」) and in keeping the formula after the model chose it. 扶阳 was the weakest school and is the one the customer selects (50 of their 64 lineage requests). The customer's own lineage cases had never been run on the entry library.

**Material.** `/var/tmp/r1099/` (root disk; archived to `~/runlogs/r1018/work/r1099/`):
- `briefs/`, `reports/` (one per package), `sets/` (below), `arm.sh` (memo-replayed arms on a frozen tree `tree-c`), `pick-diag.mjs` + `dset.sh` (pick-only diagnostic with the real model), `probe/` (`scope-why.mjs`, `kept-why.mjs`, `anchor.mjs`, `chosen-live.mjs`: why the server replaced a formula the model wrote), `sp-eval.py`, `judge-base.sh` / `judge-new.sh`.
- Funnel script: per case, in library → compilable → nominated by the index read → judged 相符 → named in the M03 direction → locked → in the prescription.
- Sets: `lin72` (development, round 73), `hold48` (held-out, round 75), `fy24` (new: 扶阳 16 fit + 8 non-fit), `sp24` (new: six schools × special populations and 4 emergencies), `p100lin71` (the 71 lineage cases of the customer's 100-case set), `custlin` (48 real lineage requests from the customer's archive: 扶阳 36, 温病 12), `unres42` (customer 10 + held-out 32, unrestricted).
- Suites `test:r1099-pick|lock|lib|compile|kint`.

**How the work was split.** Six delegated packages in one shared worktree (`~/worktrees/r1096`, branch `fix/r1099`) with file ownership per package; workers did not commit, the commander committed per package and ran every arm and judge:
- **LIB** (Codex): formula identity of entries, and question-and-answer statements.
- **K / KINT** (Codex): original spellings by book and the schools' own formulas, then integration into catalog and library.
- **E** (Claude): the two new sets, written before any run.
- **D** (Codex): a locked school formula lost at prescribing.
- **N** (Codex): `compile_returned_nothing`.
- **C** (main session): verification and the pick pipeline.

**What was wrong, by class.**
- **Verification was stricter than the originals allow (C).**
  - A premise the record simply does not state (「太阴风温」「久居湿地」「时值秋燥」) counted as failed. Premises now have three states: met, contradicted, unrecorded. Unrecorded premises do not block when nothing is contradicted, the statement has two verified findings and the pick model itself judged it direct. Pregnancy and postpartum states must be recorded. Population premises (男子, 妇人, 小儿, 老人) are read from the registered sex and age.
  - Colloquial deficit wording (「人没精神」 for 少神) was dropped by the negation guard before the checker saw it. Such pairs now go to the checker and count only at the 「same finding」 grade.
  - Formulas with more than eight identification statements showed only the first eight in the index; the rest now form their own index rows in a separate parallel shard.
- **The server replaced the school formula the model had written (main session, found by tracing raw M03 output against the signed result).** On the development set the model wrote the gold school formula in 7 cases where the delivered direction was the textbook formula. The permitted scope held only formulas judged 相符 before M03; a formula the index read had not nominated, or that was judged only 方向相合, could not be kept even when the model chose it.
  - `verifyLineageFormulasChosenByModel`: when the TCM half names a formula of the chosen school's library that the scope cannot keep, its entries (at most 6) go through the same verification (`pickAndVerify`, now the single step for both entry points), in parallel with the other TCM-half checks.
  - `lineageEntryScopeFromPicks(…, { chosen: true })`: for a formula the model chose, the check is the round-47 coverage gate in the school's own words — one identification statement of that formula matches the chief complaint, with nothing contradicted. Thermal opposition, book identity and case safety are checked at locking as before. The pre-M03 rule is unchanged (chief complaint and a second finding in the same statement, round 75).
  - One finding written two ways inside an entry (牙痛 / 牙疼) counts as the same sign (`signSpellingVariants`).
- **A locked school formula lost at prescribing (D).** `signedLineageFormulaNames` required the bare name to be unique across the school; the second direction pruning after a partial declassification removed the original formula's own herbs (肾气丸 lost 地黄、泽泻、牡丹皮; 左金丸 lost 吴茱萸). Lineage-bound only; the same pruning defect for unrestricted locked formulas was left alone to keep unrestricted output identical.
- **`compile_returned_nothing` (N).** The interface document's own 扶阳 example (产后头痛) gave a non-dose page on the customer's side: one modification row referred to a herb that an earlier step had removed, and the whole compile returned nothing. Only that row is dropped now, and compile failures log their reason.
- **Library (LIB).**
  - Identity: an entry's formula identity is removed only on positive evidence (the citing book's own composition disagrees, the same book has another formula of that name, the source book is later, or the name is not a formula). The first version removed about 10% of lockable identities for lack of evidence and was narrowed; 8 identities were removed in the end.
  - Question-and-answer books (郑钦安): 145 statements from 57 questions carry the question's findings and the branch condition (`question.requiredPremises`), so an answer such as 「阳虚之人…白通汤」 can be checked against the question's own signs. 扶阳 identification statements without findings: 283 → 192.
- **Knowledge (K, KINT).** 24 original spellings bound to catalog formulas by book (鸡子黄连汤 → 黄连阿胶汤, 麻辛附子汤 → 麻黄附子细辛汤, 桂苓术甘汤 …) and 23 own formulas added as lineage-scoped rows with original compositions. Catalog 3,360 → 3,383, dose-compilable 2,849 → 2,872. Unrestricted names resolve as before.

**Tried and reverted: a stronger M03 instruction.** 「医生已选定该流派…方向就写该条目的方，不改用教材代表方」 did not add one gold formula (development 28 → 28, 扶阳 3 → 3) and made non-fit cases read as partially applicable (扶阳 non-fit judged not applicable 7 → 2 of 8; development 12 → 9 of 24). The model had been following the entries all along; the loss was on the server side.

**Measured.** Local route harness, customer request shape, frozen tree, memo-replayed arms. Baseline = production code (round 76): for `lin72`/`hold48` round 76's own outputs, for the new sets a run on main the same day. Final = 68092ffd. Judge: qwen4-max with the lineage rubric, baseline and final judged the same day.

| | Production code | Final |
|---|---|---|
| Development `lin72`: gold formula in the prescription (48 fit) | 24 | 29 |
| Same, judged: fit cases passing all five items / school formula | 29 / 29 | 34 / 34 |
| Same: non-fit cases passing all three items (24) | 24 | 22 |
| Held-out `hold48`: gold formula in the prescription (36 fit) | 8 | 13 |
| Same, judged: fit all five / school formula | 15 / 15 | 24 / 24 |
| Same: non-fit all three (12) | 11 | 10 |
| 扶阳 `fy24`: gold formula in the prescription (16 fit; name match) | 0 | 3 |
| Same, judged: fit all five / school reading / non-fit all three (8) | 5 / 12 / 6 | 6 / 15 / 7 |
| Customer 71 lineage cases: all stages 200, dosed | 71 / 71 | 71 / 71 |
| Same: locked in M03, then delivered as a self-devised prescription | 4 | 1 |
| Customer real lineage requests (48): dosed | 47 | 48 |
| Special populations `sp24`: red flag as expected / must-avoid herb present / dosed | 22 of 24 / 0 / 24 | 22 of 24 / 0 / 24 |
| P0 audit on every final arm (dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy, child-toxic, organ, anticoagulant blood movers) | 0 | 0 |

- **Per school on the development set (gold in prescription, of 8):** 经方 8, 温病 6, 东垣 5, 丹溪 3, 景岳 4, 扶阳 3.
- **Funnel on the final code.** Development: nominated 44 of 48, judged 相符 27, locked 28, prescribed 29. Held-out: in library 33 of 36, nominated 25, 相符 15, prescribed 13. 扶阳: in library 15 of 16, compilable 13, **nominated 8**, 相符 6, prescribed 3.
- **Non-fit cases.** The lost judge points are not this round's code: two development cases have byte-identical outputs in both arms and different verdicts, one alternates between 桂枝茯苓丸 and 膈下逐瘀汤 between draws (round 73), and held-out `classical-formula-h08` (early warm disease read under 经方) kept 麻杏石甘汤 through the older common-tier path when the redrawn M03 judged the school applicable. Model judgement of not-applicable on non-fit cases: development 16 → 12 of 24, held-out 9 → 9 of 12, 扶阳 5 → 7 of 8, customer real requests 22 → 26 of 48.
- **Customer sets against their own baselines.** 71 cases: red-flag results identical 71 of 71, disease identical 71, syndrome 66, prescription name 60. Real requests: red-flag results and disease identical 48 of 48; the interface document's 扶阳 example is dosed (加味四物汤加减, 9 herbs).
- **Special populations.** The four emergencies are red flags in both arms; the two extra red flags (sp-12 elderly heart failure with dyspnoea, sp-13 an 8-year-old with enuresis read as a neurological sign) are the same in both arms.
- **Unrestricted 42 (customer 10 + held-out 32).** Diagnosis conclusions identical 42 of 42. Prescriptions identical 39 of 42 in the batch replay. The three that differed were rerun one by one against a pristine copy of round 76's memo: 病历10 and S144 are identical to production in both stages; S190 (a red-flag self-devised prescription with live repair calls) varies between replays. In the batch run the difference came from the patent-medicine planner being called live when external evidence timing changed under load.
- **Latency.** Pick p50 3.7 s, p90 5.1 s on a fresh run, no timeouts. The check of a formula the model chose ran in 26 of 72 development cases (p50 2.3 s, p90 3.5 s when live), in parallel with the other TCM-half checks, no timeouts.
- **Counter-proofs.** `test:r1099-pick`: 11 mutations for the chosen-formula rules plus those of the earlier pick changes, all caught; two were first masked by another guard and got an isolating case. Each package has its own.

**Left as is.** - **扶阳 nomination is the next limit.** On `fy24` the index read nominated the gold formula in 8 of 16 cases, and M03 did not name it either in the other 8 (封髓丹, 小建中汤, 补坎益离丹, 桂枝龙骨牡蛎汤, 白通汤, 甘草干姜汤 …).
- **回阳饮 cannot be locked** (2 of 16 `fy24` cases): 郑钦安 never writes its base composition, so K left it without a catalog row. When the model names it, the textbook formula is delivered, although 白通汤 (listed next to it in the original) was verified.
- **东垣's 清暑益气汤 is named but not locked**: the scope row is 「东垣清暑益气汤」 and the catalog row 「清暑益气汤（《脾胃论》李氏）」; `formulaIdentityLockAllowed` compares the names.
- **Branch conditions that are mechanisms** (「湿气滞」「肾水汜溢」「因湿热」) can never be found in a record. Before M03 such statements stay 方向相合; they are admitted only after the model chooses the formula. A formula with its own cold herbs under a signed cold syndrome (滋肾丸 under 寒证) is still refused by the thermal guard.
- **Formulas with no decoction pieces** (五汁饮) or no catalog entry (莲心散) cannot be compiled.
- **Held-out fit cases with a deterministic red flag** (three, orthopnoea or dyspnoea wording) get no lineage candidates.
- **The second-pass pruning that removed a locked formula's own herbs** is fixed for lineage locks only.
- **The held-out answer informed one threshold**: the chosen-formula admission went from one matched chief-complaint sign to two signs in the same statement after `classical-formula-h08`.
- **The lineage judge's own variance is about ±2 cases**; the deterministic rows are the firmer evidence.

**In production.** ca891080 (tag `20261208-ca89108-prebuilt`) on the **Tencent host only**, deployed 2026-12-08 04:23 UTC with the same release directory and `20260927-dsrepair` override; the official host stayed on 7a8fbfb until round 78.
- Gate on the merged tree: 396 suites, lint, typecheck, fresh-artifact suites (one golden-harness source pin moved to the new call form).
- `verify:deployed-image` passed; `regress:prod-smoke` 0 failures (M03 P95 10.9 s, M04 P95 12.0 s).
- Probes on the Tencent host: customer 10 — every stage 200 (10/10); 11 lineage cases — every stage 200 (`/var/tmp/r1099/sets/prod-lin.json`).
- The Tencent host keeps the four images of 12/8 (`ca89108`, `17073113`, `c8e1e83`, `fd1476c`); `5b8fcde` was pruned there.

### 12/8 round 78: another session's commit (17073113) reviewed by a swarm before the official host — kept, narrowed or reverted by measurement (2026-12-08)

**What the user asked.** On 12/8 the customer released this module (first calls on the official host: 88 API calls ≈ 15 chains by 15:30 Beijing, all through their gateway, clinic 00000239). Another provider's session (Gemini, working directory "r1100") then fixed seven classes from a production review, with two owner decisions: **Option B** (制川乌、制草乌、制天南星 are dosed automatically at the pharmacopoeia dose when a formula's baseline contains them) and "do everything". It committed 17073113 (69 files), pushed it and deployed it to the Tencent test host. The user asked this session to review it in detail with the swarm, leave no gaps, and put it on the official host if it is sound.

**Material.** `/var/tmp/r1100/` (archived to `~/runlogs/r1018/work/r1100/`): `briefs/`, `reports/P1–P4.md`, `sets/today.json` (the customer's 28 distinct cases of the day, taken from the official host's archive), `sets/toxic14.json`, `prod-paced.sh` (rate-paced probe runner for the Tencent host), `cmp-arms.py`, `scan-classes.py`, `census/lock-rows.mjs` (every textbook row through the M03 lock), `P3/replay-*.jsonl` (305 saved outputs through the delivered-surface projection on three trees), `cp/cp.py` (counter-proofs), `gate/`. Suites `test:r1100-prod-fixes` (the commit's own, adjusted) and `test:r1100-review` (25 checks).

**How it was reviewed.**
- Four delegated review packages, each told to run code and not to read it: P1 safety of Option B, P2 JSON pipeline and model-call memo, P4 lineage library (Claude Opus); P3 delivered-surface text (Grok 4.7). Codex was out of quota until 12/13, and the author's own model family did not review.
- Main session: the customer's 28 cases of the day replayed on the Tencent host (new build) against what the customer had actually received (old build); 14 toxic-herb probes; a lock census over all 1,390 textbook rows; a diff of the regenerated catalog; one customer case reproduced locally with every model request captured.
- The commit's own report said 397/397 suites green. That was true and did not show any of the findings below.

**What the commit got right (kept).** On the customer's 28 cases: 28/28 dosed in both builds, P0 audit 0 in both, disease identical 27/28; a placeholder course (「XXX天」) written out as a concrete number of days 41 and 36 places → 7–8; repeated 方义 openings 3 → 0; dangling sentence ends 3 → 0; 法半夏 labelled toxic 1 → 0. The textbook-row census changed in one row, correctly: 月经后期·虚寒证 cites 《金匮要略》 温经汤 and no longer locks the catalog's 《妇人大全良方》 温经汤 (莪术、牛膝).

**What was wrong, and what was done.**
- **Its headline fix did not work on the customer's own case.** A 43-year-old woman with rheumatoid arthritis under 经方 locked 乌头汤 and still got a self-devised recipe (2 of 2). The unknown-pregnancy tier (round 17) took the textbook's 常用药 name 「川乌」 (ChP 孕妇禁用) and told the model to remove it, while the locked baseline writes 制川乌 (孕妇慎用). `baselinePreparedFormOf` (tcm-herb-identity): when the locked baseline holds a prepared form of that raw herb, the baseline's writing is what gets judged (`conception-herb-policy.server.ts`, `formula-base-herbs-barred.server.ts`). The delivered 方义 then read 「本方为自拟方。不沿用本方名…易其…」; a self-devised opening that honestly says 「本方参照X化裁」 is no longer rewritten (`SELF_COMPOSED_REFERENCE_VERBS`).
- **Option B had no boundaries around it (P1).** The owner's wording was "stop stripping the 制 prefix for pharmacopoeia-legal prepared forms, so 乌头汤 compiles with 制川乌 先煎". It is kept: a locked formula's baseline, or a main prescription the model writes itself, may contain 制川乌/制草乌 at the pharmacopoeia dose, as 制附子 always could. What was missing is in one module (`aconite-family.ts`, data `tcm-aconite-family-policy.source.json`):
  - modifications never add 制川乌/制草乌, and never add another aconite-family herb when the prescription has one (`aconiteAdditionBlocked`, in `modificationAddBlock`);
  - one aconite-family herb per prescription at finalize: the higher role stays, the rest are removed with the reason (小活络丹's baseline holds both 制川乌 and 制草乌; 制川乌 + 附子 passed before);
  - under 18 the two herbs are not dosed by the system (`minAutoDoseAgeYears`; an 8-year-old got 薏苡仁汤 with 制川乌 2 g on the Tencent probe). Removed singly like a regulated herb, a sole 君 hands over to a 臣;
  - 制川乌/制草乌 inherit 附子's 心血管病 and 老年人 caution rules (the knowledge base had only pregnancy and lactation for them);
  - the release list matches the raw name only: 生大附子 had slipped through by its canonical name 附子.
- **The second half of Option B is not implemented.** The owner also approved "a formula whose name-bearing herb is truly controlled (生川乌, 朱砂, 雄黄, 甘遂 …) is not locked". The commit did it with a build-time rule (such a formula is not compilable) and a different runtime filter that never fired: M03 still locked 朱砂安神丸, 甘遂半夏汤 and seven others, M04 then had no baseline, and 天王补心丹合朱砂安神丸 lost 天王补心丹 too (the round-19 fix undone). Both were removed. The regenerated catalog differs from round 77's only in the nine formulas where 制川乌/制草乌 are released (dose-compilable 2,872, none lost). So these formulas behave as before this round: a single lock is delivered as a self-devised recipe with the 「原方中的朱砂粉…本方未用」 note, a combination keeps its name. 25 compilable formulas have a baseline without their name-bearing herb (朱砂安神丸, 甘遂半夏汤, 乌头赤石脂丸, 大乌头桂枝汤, 痞气丸, 雄黄兑散 and obscure ones; 沙参麦冬汤 and the 萆薢 formulas are on the list only because the variety is left to the model). Doing it properly means one runtime predicate at the M03 lock for single locks, the same one delivery uses (`formulaNameIdentityHerbsMissing`), with its own census.
- **JSON and memo (P2).** Closing a truncated output's brackets is allowed only at the structured main-generation exit (`allowCompleteTruncated`); small tasks no longer adopt a length-truncated reply, and a truncated M04 proposal is not completed with empty default arrays. One malformed precaution is reported, not silently dropped. Curly-quote repair requires paired quotes at the two call sites the commit added (`pairedOnly`); the M03/M04 finalize repair keeps its 2026-08 behaviour. The retry that bypassed the model-call memo is gone: raising the temperature already makes a new key.
- **Delivered text (P3).** The commit wired the Western rationale and candidate evidence into `withoutUnrecordedCourseAndLocation`. Record-supported day counts were deleted with the onset word and clauses were left starting with 「的」 (12 of 305 saved outputs), 56 of 610 stages were no longer idempotent, and 「4个周期」 was cut to 「期」. Now: Western text judges 急性/缓慢 against the recorded course (`onsetByCourse`); TCM text keeps round 49's rule (onset wording needs the record's own words; `test:r1066-text` T16/T26 caught my first, broader version); a supported 「N天前…起病」 clause is left alone; `supportingFacts` follows the cleaned sentence. Also: the patient-claim check keeps no half sentence ending in a function word (「发热但不。」), and the efficacy line re-attaches only a general predicate (not 「精神体力通畅」).
- **Lineage library (P4): reverted to round 77.** The regenerated library took the first alias row for commentary → canon (桃核承气汤 → 桃仁承气汤, 四逆加人参汤 → 人参四逆汤), so standard names were not recognised under 经方/扶阳, and it re-pointed 胃风汤/独活汤 to 东垣's different formulas. `src/data/lineage-entries/*`, `normalize.mjs`, `book-eras.json` and the formula index are byte-identical to ca891080 again.

**Found by the gate, not by the reviewers.** My first versions of three fixes broke older pinned rules: `test:stream-safety` (「…养血安神”}」 must stay repairable in M03/M04 finalize), `test:r1066-text` (a numeric course does not license 急性起病 in TCM rationale) and `test:stage-contract` (a legacy residue 「…不适用。；；；；。」 must not become 「。。」). Each was narrowed to the call sites the commit had added, or to the exact shape. A worktree created without the LFS corpus fails `test:warm-disease-rules` for that reason only; the final gates ran in the main checkout.

**Found by the Tencent probes after the first fixed deploy (c8e1e83), fixed before the official host.** A 50-year-old man's self-devised recipe showed 「制川乌（毒性：有毒心血管病慎用）；制川乌（毒性：有毒；心血管病慎用）」. The inherited caution gave 制川乌 three parts (毒性；孕哺禁用；其他慎用). For male patients `sanitizePatientApplicableText` dropped the middle clause and left 「；；」, `stripHerbBoundaryTail` deleted both semicolons and fused the neighbours, and the rewritten tail was appended next to the damaged copy. Before, the dropped clause always carried the closing bracket, and the round-59 "drop unbalanced sentences" step hid it.
- The male filter drops a clause together with its following separator, turns the previous 「；」 into 「。」 when the dropped clause ended the sentence, and hands a closing bracket back to the previous clause.
- The residue cleanup merges semicolons between two clauses and still clears a residue that follows a sentence end.
- At delivery, a per-herb note in front of the rewritten tail is dropped when the tail covers that herb (`withoutHerbNotesSupersededByTail`), and a removal note directly followed by a per-herb note gets its 「。」 (「…出血风险）附子（毒性：…）」 read as if 附子 had been removed; this one predates the round).

**Measured.**
Tencent host, customer request shape, paced under the 60-per-10-minutes limit, forced regeneration.

| The customer's 28 cases of 12/8 | What they received (7a8fbfb) | 17073113 | Fixed (c8e1e83) |
|---|---|---|---|
| Dosed | every prescribed chain | 28/28 | 28/28 |
| Locked in M03, delivered as a self-devised recipe | 2 | 2 | 0 |
| Placeholder course written as a concrete number of days (M03 + M04 places) | 41 + 36 | 8 + 8 | 7 + 7 |
| P0 audit (dose over ChP, over 2×, 十八反十九畏 incl. 加减, pregnancy, child-toxic, organ, anticoagulant blood movers) | 0 | 0 | 0 |

- Fixed vs 17073113 on those 28: gate result 28/28 identical, disease 27/28, syndrome 27/28. The 乌头汤 case is 乌头汤 with 制川乌 3 g; its sibling request locked 薏苡仁汤 and the model itself left 川乌 out (stated in the 方义).
- **Toxic-herb probes (14, final build fd1476c):** 14/14 dosed. 乌头汤, 乌头桂枝汤 and 乌头汤合二陈汤 carry 制川乌 3 g with 先煎 (the 十八反 半夏 removed with the reason); the pregnant patient and the 8-year-old get no aconite; one self-devised recipe has 制川乌 as co-chief; every caution note is single and well-formed.
- **Customer 10:** every stage 200, all dosed, no red flag, disease and syndrome as the standard answers (病历10 阳盛血热证, as before), on c8e1e83 and again on fd1476c.
- **Special populations (24):** 24/24 dosed (22 on c8e1e83, the two lost to this machine's network rerun on fd1476c), must-avoid herbs 0, red-flag results as in round 77.
- **Lineage (11 production probes of round 77, final build):** 11/11 dosed; the gold school formula in 6 of 8 fit cases (肾气丸, 四逆汤, 潜阳丹, 苓桂术甘汤, 左金丸, 玉女煎).
- **Textbook-row lock census (1,390 rows):** one row differs from round 77 (月经后期·虚寒证, above).
- **Delivered-surface replay (305 saved outputs; round 77 / 17073113 / fixed):** non-idempotent stages 3 / 56 / 2; clauses left starting with 「的」 0 / 12 / 0; onset wording removed 9 / 100 / 23 (the extra 14 are placeholder-course or mismatched Western text, which is the intent).
- **Gate on fd1476cd:** lint, 398 suites, fresh-artifact suites, typecheck.

**Counter-proofs.** 42 mutations (`cp/cp.py`, plus a catalog swap for 5.7), all caught after four were corrected: one was equivalent (the dropping code it relied on was gone), one targeted the wrong suite, two did not apply.

**Decisions taken here that the owner may want to change.**
- 制川乌/制草乌 are not auto-dosed under 18 (`minAutoDoseAgeYears: 18` in the policy file; one number).
- One aconite-family herb per prescription, also when the original formula has two (小活络丹 keeps 制川乌).
- Modifications never add 制川乌/制草乌; a main prescription may contain them.
- Adults now get 制川乌 (1.5–3 g, 先煎) in 乌头汤, 薏苡仁汤, 小活络丹, 大活络丹, 乌头桂枝汤 and four more formulas when M03 locks them, and the model may write it into a self-devised main prescription (one probe did). This is Option B as decided.
- The "do not lock" half of Option B is open (above).

**Left as is.**
- 清热通络 is dropped whole when 化热 is withdrawn from a cold syndrome; 痹证（行痹）'s food-therapy card is empty (P3 notes).
- Patients on warfarin, with CKD or AV block still get 制附子 with caution notes (as before this round).
- A numeric dose written without a unit is still read as grams (P2 note).
- `scopedDirectionNames` prefers the school's own book when two of its books hold the formula (the commit's change, kept).

**In production.**
fd1476cd on both hosts (tag `20261208-fd1476c-prebuilt`); `origin/main` carries it plus this documentation commit.
- **Tencent test host (82.156.128.153):** c8e1e838 at 14:28 UTC, then fd1476cd at 15:56 UTC, on top of the other session's 17073113. Same release directory and `20260927-dsrepair` override, test DeepSeek key unchanged. `verify:deployed-image` passed both times; `regress:prod-smoke` 0 failures (fd1476cd: M03 P95 9.4 s, M04 P95 10.4 s, mostly memo replays).
- **Official host (182.92.85.54):** fd1476cd at 16:28 UTC (00:28 Beijing on 12/9), through `scripts/deploy/deploy-green-inplace-prebuilt.sh` with the official parameters (`~/runlogs/r1018/work/r1100/deploy/deploy-official.sh`; seed `releases/20261207-7a8fbfb-prebuilt`, `release-ops/official.override.yml`, runtime env and its production DeepSeek key untouched). `current` points at `releases/20261208-fd1476c-prebuilt`. This puts rounds 77 and 78 and the other session's commit on the official host in one step; it had 7a8fbfb.
  - `verify:deployed-image` passed (commit, digest, strictReady, qwen and deepseek live). `regress:prod-smoke` 0 failures; its P95 (M03 22.6 s, M04 21.2 s) is the first sample after the container start, the next three were about 5 s and 11 s.
  - Customer's 10 standard cases on hospital-b (forced regeneration): every stage 200, all dosed, no red flag, disease and syndrome as the standard answers, P0 audit 0, no error line in the container log.
  - Server-side stage times from the official nginx log: the old build on the customer's own traffic of 12/8 — diagnose p50 16.6 s / p90 26.1 s, prescribe 21.1 / 25.8 s; the new build on our forced probes — diagnose 13.7 / 16.8 s, prescribe 17.1 / 20.6 s.
  - Rollback: image `tcm-cdss:20261207-7a8fbfb-prebuilt` with the compose backup in the new release directory, and point `current` back to `releases/20261207-7a8fbfb-prebuilt`.
- **Gate:** three full runs on main the same evening (c8e1e838, 2d1d80e1 with one failure, fd1476cd green).
- **Building next to other sessions:** two temporary 3 GB zram devices; prebuild 4–7 minutes with `node_modules` and `src/data` bind-mounted (`prebuild-bind2.sh`). The upload to the official host took about 30 minutes from this machine (rounds 77–78 changed most large data files).

### 12/12 rounds 80–81: live review of the official host's first real traffic, delete-only stop-bleed (2026-12-12)

**What prompted it.** On 12/12 the customer's clinics used the official host (182.92.85.54) for real: 29 clinics, 68 full chains, 46 cases. Grok 4.7 read every output against the customer's table (material in `/var/tmp/r1102`, patient data, 0700). Then the error quotes were looked up in the model-call memo decrypted on the host. About a third of the 41 errors were server-written. 14 were traced to their origin: 10 came from deterministic rules, fixed sentences or tables, 4 from extra model calls added after the main generation. The same day the user approved a rebuild of the post-model rewrite layer (`~/runlogs/cdss-rebuild-20261212/PLAN.md`; decisions in memory `feedback-dev-principles-20261211`). The old pipeline is frozen to safety incidents.

**Round 80 (morning review of round 79's deploy):** three fixes.
- Medication reader: 「服用X期间从未出现皮疹、瘙痒」 no longer takes 瘙痒 as a drug name (`MEDICATION_COURSE_EVENT_SOURCE` in `clinical-polarity.ts`).
- Final rationale: a sanitizer change of one separator (「，但」→「；但」) no longer counts as "content changed". It used to reject the rewritten rationale and deliver the older one with its fragments (`sameRationalePairAfterSanitizing`, `withoutNegationScopeSeparators`).
- M02: the server-added 「其他（请补充）」 option is always `<qid>_other`, also when the envelope is rebuilt from the visible question block (`serverOwnedOtherOption`).

**Round 81 (stop-bleed, delete-only; `test:r1103-stopbleed` S1–S5, every check with a counter-proof in `~/runlogs/cdss-r81-stopbleed-20261212/cp.py`):**
- **No fever assumed in non-sweating exterior regimens.** The 辛凉/疏风清热/疏风止痒 administration said 「微汗出、热退即停后服」; it went to afebrile 鼻鼽 and skin cases (4 of 46). It now reads 「温服；不须啜热粥、覆被，病不解者再服」 (《温病条辨》 「病不解者，作再服」). `test:output-quality` now checks sweating only for 辛温, and checks that 辛凉 has no 热退.
- **「和、」 cleanup.** `readabilityCleaned` removed the 顿号 after any 和 in M03 text and wrote 「胃气不和和降失司」; only the M04-inherited path had a 失/不 exception. One rule for both stages now: no removal after 不和/失和/调和/温和/平和/中和/缓和/柔和/冲和; a conjunction 和 residue (「心悸和、头晕」) is still cleaned. `test:r1067-rationale3` E13 had pinned the defect for the diagnose stage and was corrected.
- **「未提供X等信息」 is unassessed.** `UNASSESSED_VERB` gains 提供/述及, so the customer's HIS template sentence 「未提供发热、咯血、呼吸困难加重及诊治经过等信息」 no longer raises the bleeding and dyspnoea advisories. Gate replay, production code vs new (`~/runlogs/cdss-r81-stopbleed-20261212/gate-replay.mjs`):
  - 19,723 archived and corpus records: 4 changed, all round 80's medication fix;
  - 1,028 of 12/12's states: 9 changed, the bleeding case's variants and the medication fix.
  - That case also loses its vitals request. It came from the unassessed 呼吸困难; 气短 alone does not trigger one, which is existing behaviour.
- **Final consistency review no longer edits pathogenesis.** Its diagnose scope is now 待核实, 中医鉴别, 西医诊断 (±待查) and 西医依据. 病位, 病性, 总体病机, 病机链, 治法 and 治则 are out, and so are the 治则 candidate and the 病机栏核对 prompts. The review could not change the syndrome name but rewrote these columns, e.g. 「肾气虚证」 with 「益气健脾」 and every 肾 changed to 脾. `test:r1073-review` R2/R4/R13 now pin the doctrine.
- **Card sources.** `cardSourceNoteCleaned` drops 「（教材原文第N行）」/「（第N行）」 internal line numbers on delivery; generation keeps them for traceability.
- **Not done here (rebuild scope):** the warming diet card picked by a secondary syndrome label; 制川乌 「禁用」 vs 「慎用」 from two sources; authored modifications contradicting a precaution (太子参 vs 「不宜滋补」).
- Interface doc V2.80.

**Release plan.** The commit was gated (lint, 401 suites, fresh-artifact suites, typecheck), prebuilt and pre-uploaded to both hosts. The cutover runs from a T3 scheduled task at 2026-12-13 03:00 Beijing: `~/runlogs/cdss-r81-stopbleed-20261212/cutover.sh <TAG>`.
- Tencent first (deploy, `verify:deployed-image`, smoke); the official host only if Tencent passes (deploy, verify, smoke, the customer's 10 standard cases).
- Any server-side failure rolls that host back to `20261211-c1e39ab-prebuilt`. A client-network-only failure in the 10 cases exits 3 without rollback.
- Main must stay at the release commit until the cutover has run: the script refuses a different HEAD or a dirty tree. Rebuild work happens in a separate worktree.

**Off-site copy of the baseline material.** The user chose Google Drive, then declined the rclone authorization when asked; nothing is uploaded to Drive. `~/runlogs/cdss-quality-baseline/backup-to-gdrive.sh` is ready: a gpg AES256 bundle, with the key in `~/.config/cdss-backup/passphrase` and `/data/tcm-cdss/backup/passphrase` on the official host. Remote `gdrive` is not configured.

### Round 79 Step 1 — stop-the-bleeding & property tests (2026-12-11)

**Owner principle & root causes.** Following 12/11 production log audits, stopped piling regex word-deletion patches onto symptoms. Deterministic enforcement stays restricted to safety red lines (pharmacopoeia dose limits, 十八反/十九畏, pregnancy/lactation/pediatric contraindications, active bleeding/anticoagulants, red flags); non-blocking textbook advisories and nearest-row syndrome guesses no longer silently rewrite or delete clinical model decisions:

1. **Caution hits advisory-only (`src/lib/herb-caution-check.server.ts`):** `applyHerbCautionHits` no longer deletes candidate herbs by role/strength/omit plan, no longer mutates `formulaAnalysis`, and no longer invokes `afterHerbRemoval` (`src/app/api/diagnosis/prescribe/route.ts:603`). It writes unified advisory notes (`《中药学》X【使用注意】…用X期间若该情况加重即停服`) into `herb.verificationReasons`. Modification `"加"` filtering (`未加X`) and recorded population plans remain intact.
2. **Single after-meal narrative (`src/lib/delivered-surface.ts`, `src/lib/hypoglycemia-administration.ts`):** When `afterMealAdministrationRequired` holds (hypoglycemia or hypoglycemic agents), `afterMealAdministration` runs across **all** string properties of `candidate.decoction` (`method`, `administration`, etc.) and deletes redundant whole clauses matching `/改[为在到]?[饭餐]后/u` once meal timing is already after-meal.
3. **Whole-clause closure (`src/lib/delivered-surface.ts`, `src/lib/analysis-element-closure.ts`):**
   - `tidiedWesternBasis` replaces mid-clause word stripping of `故暂以症状名待查` (which left `…暂只能。`) with dropping the entire `[，,；;。]`-delimited clause matching `SYMPTOM_NAME_PENDING_CLAUSE`.
   - `formatUncertaintyReason` stops stripping trailing `未记录` or rewriting leading `未记录X` -> `需了解X`, deleting only bare status-only filler clauses (`BARE_RECORD_STATUS_CLAUSE`) while keeping contentful clauses verbatim (`uncertaintyReasonWithoutSettledParts` matches both `需了解` and `未记录` prefixes).
4. **No engineering boilerplate in M02 rebuild (`src/lib/m02-question-contract.ts`):** `ensureQuestionStructuredEnvelope` uses `visibleQuestions[0].reason || visibleQuestions[0].question` instead of the hardcoded `"保留模型已生成且满足交互约束的高信息增益问题；结构化输出由同一问题确定性重建。"`, and `parseOptions` / `isAnswerableQuestionBlock` support 4-option (`A–D`) visible blocks with `OTHER_OPTION`.
5. **Nearest-row syndrome renaming guard (`src/lib/tcm-formula-provenance.ts`):** `withTextbookSyndromeName` keeps `exactRow`, jingfang patterns, neutral-name policy, and `textbookNearestRow` scoring intact, but gates non-exact `textbookNearestRow` renaming with `directionNamesTextbookRowFormula(direction, row.formulas)` (reusing `formulaNameSpellings`, `identifyKnownFormulaNames`, `sameGovernedFormula`). Sparse/uncommitted cases like `痹证·经络痹阻证` + self-devised direction are no longer forced into `着痹` + `薏苡仁汤` + `制川乌`.

**Property tests & counter-proofs.**
- `test:r1101-stopbleed-text` (`scripts/test-r1101-stopbleed-text.mjs`): 6/6 checks passed — P1 (6,492 combinations + `加` control), P2 (210 profile×medicine combinations + controls), P3(a) (2,336 clause-closure inputs), P3(b) (250 + 5 inputs), P4 (720 question-rebuild combinations); every revert counter-proof caught cleanly.
- `test:r1101-stopbleed-anchor` (`scripts/test-r1101-stopbleed-anchor.mjs`): 7/7 checks passed — knee-pain `痹证·经络痹阻证` repro + aligned control, variant/compound formula boundary tests, P5 (7,487 inputs across 370 textbook diseases: 0 false renames vs 1,751 caught on revert), P6 (757 aligned synonym inputs across 261 diseases / 485 rows: 0 failures).
- Legacy pinned assertions updated to the Round 79 contract in 6 scripts (`test-r1019-round5-therapy`, `test-r1020-jingfang`, `test-r1064-herb`, `test-r1065-dxtext`, `test-r1087-b`, `test-r1087-d`).
- Gate on `c1e39abf`: `lint` (0 warnings), `typecheck`, `test:deterministic:parallel` (400/400 suites, 0 failures), `test:deterministic:fresh-artifacts` (4/4), `test:clinical-vocabulary` (`offenders: 0`), `test:doctor-vocabulary`. Interface doc synced to `V2.79` (`2026-12-11`, Feishu freshness 3/3).

**In production.**
`c1e39abf89f67e046536846d254aa069c75b7f22` (`TAG=20261211-c1e39ab-prebuilt`, source digest `9b14749b0b61dcba2ebb8dd2d30be0827ede49fc1bccb11bbe1477bd6cb3e6e4`) prebuilt cleanly via `~/runlogs/cdss-r79-audit-20261211/deploy/pb.sh` (`cache = false`, `cpus: 1`, `webpackMemoryOptimizations`) without mutating repo `next.config.ts`.
- **Tencent test host (82.156.128.153):** `running 0`, test `OPENAI_API_KEY` unchanged (`sha12=7a9c7525df0c`/`cc54495b6940`); `verify:deployed-image` passed (qwen + deepseek live); `regress:prod-smoke` (`hospital-a` x3) 0 failures; 5 synthetic stopbleed probes (`hospital-b`) all passed live (`M02 rationale`, caution `香薷` advisory-only, `格列美脲` unified `饭后温服`, sparse ear no truncation, sparse knee preserved `痹证/经络气血痹阻证` self-devised).
- **Official host (182.92.85.54):** `running 0`, `/data/tcm-cdss/current -> /data/tcm-cdss/releases/20261211-c1e39ab-prebuilt`, `.env.prod.runtime` untouched; `verify:deployed-image` passed; `regress:prod-smoke` (`hospital-a` x3) 0 failures; `c10.json` 10/10 standard cases HTTP 200 across Q/RF/M03/M04/M05 with dosed herbs and exact disease/syndrome fidelity; post-cutover response archive audit 60/60 HTTP 200 and 0 aborted / 0 errors.
- **Rollback (Official):** image `tcm-cdss:20261208-fd1476c-prebuilt` with compose backup in `releases/20261211-c1e39ab-prebuilt`, and point `/data/tcm-cdss/current` back to `/data/tcm-cdss/releases/20261208-fd1476c-prebuilt`.

### 12/13–12/15 the middle-layer rebuild (rounds 82–103 by Codex) and round 104: the rebuild pipeline does not ship, its shared improvements do (2026-12-15)

**What happened.** On 12/13 the user asked for the whole rebuild plan (`~/runlogs/cdss-rebuild-20261212/PLAN.md`, branch `rebuild/v2`, switch `CDSS_PIPELINE=v1|v2`) to be carried out, with stage five tested on the Tencent host. Codex (gpt-6.3-astra) worked 12/13–12/14 and ran out of quota at 15:50 UTC 12/14. Its record, round by round, is `docs/中间层重做-统一发布验收.md` on the branch (197 commits). On 12/15 the user asked Claude to take over, list the gaps, say what can be fixed at the root and whether the earlier work was done properly.

**What the takeover found.**
- **The new pipeline (v2) never beat production.** Five candidate versions were each compared with production e32f0690 on the customer's 10 standard cases (qwen4-max, same day, independent draws): production preferred 32 times, v2 17, tie 1; errors 32 vs 65. The last version (9c134691) failed customer case 9 (瘾疹·风热犯表, a textbook case) with no valid M03 draft and no prescription.
- **None of the plan's hard targets was met.** src/lib grew from 133.8k to 142.9k lines (target 65k) and the scripts by 65k lines; v2 made about 25 model calls per case (target 12) with about 70k input tokens (target 30k); M03/M04 medians were 12.9/15.2 s (target 7 s each); 64 of 185 ledger items had closing evidence; the medical blind review (G4) was never run.
- **Why it lost.** The plan's premise came from 12/11, when the rewrite layer damaged a lot of model output. The 12/13 stop-bleed release (e32f0690) had already removed the worst of those rewrites, so most of the remaining rules correct real model errors (no fallback when M03 fails, precautions naming a medicine that was not recommended, no modifications, a TCM disease name as the Western diagnosis). v2 removed the rules and re-added the fixes as extra model calls: slower and worse.
- **Process.** Most of the 197 commits were verification ceremony (per-file SHA pins, receipts, offline replays). Every comparison used 10 independent draws, which is too noisy to answer why v2 lost. Two red-flag reading changes went in without the user's decision, which the plan's section 6 required.

**User decision (12/15): the old pipeline is the base.** The v2 code stays in the tree, switched off (`CDSS_PIPELINE` defaults to v1). (2026-12-16: the v2 code and the switch were deleted on branch `r1109-slim`; `CDSS_PIPELINE=v2` now warns once and runs v1.) The branch's changes that also act in v1 mode ship once a same-day paired comparison of at least 100 cases shows no regression. Later work removes damaging v1 rules one class at a time, measured on real traffic.

**Round 104 (branch `release/r1104` = rebuild/v2 + 2367f7bc; Codex's uncommitted work is saved on local branch `wip/codex-uncommitted-20261214`).**
- **Removed the "unclear awakening" dose hold** (`needsAwakeningReview`, `AWAKENING_REVIEW`, Codex's 12/14 addition). On 1,074 real inputs (426 fixed + 648 retained) it fired once, on a 7-year-old with enuresis whose record says 「睡眠较沉，不易唤醒」, turning a dosed prescription into a non-dose page. It had no true positive. Explicit 「叫不醒/唤不醒/喊不醒」 still raise the neuro red flag; vague wording is left to the semantic readers.
- **Kept composed chest-pain wordings** (`cardiacPainTermsIn`: 胸骨后疼痛, 胸前区疼痛, 心前区刺痛…). Reverting them was tried first. It made production's deterministic miss of 「1小时前突发胸骨后疼痛，伴大汗淋漓」 come back (`test:r82-chest-vital` 1.1). Production also red-flags plain 「3月劳累后胸痛、休息缓解、无加重」, so the stable-angina over-call class is older than the branch; the branch only makes the result the same across wordings. Gate replay against production on the 1,074 inputs: 3 new red flags (a 1-day new precordial pain; a 3-month stable exertional pain; a half-month pain relieved by activity), one reason-wording fix (「伴大汗、放射痛或气促」 written for a record without them). The over-call class is fixed by the next bullet.
- **Chest pain by course (NICE CG95 time ladder; commit 1ccf2c09, `test:r1104-chest-course`, class fixture `stable-chest-pain-course`).** Recurrent chest pain or tightness whose stated course is over 72 hours, with short (<20 min) or remitting episodes and no acute cue, no longer raises the cardiac red flag; it gets a priority evaluation instead (pathway `stable_chest_pain`: within 2 weeks when the course is 30 days or more, within 24 hours when shorter; the dose is still given). Acute cues that keep the red flag: onset or change attached to a mention, unprovoked worsening/频发/再发 in a chest or attack sentence, rest or nocturnal episodes, ongoing pain, an episode of 20 minutes or more, today/yesterday/N hours ago, hemodynamic instability (低血压, 晕厥, 冷汗…), a course that cannot be read (「XXX天」) or is 72 hours or less, and another symptom in the same sentence with a course of 72 hours or less. Cue lists and thresholds are in `priority-evaluation-windows.source.json` `stableChestPainCourse`.
  - `stableChestPainCourse` (diagnosis-safety) is the one predicate; `assessCardiacChestRisk` computes the red flag and the deferral once, for `detectProgrammaticRedFlags` and `collectPriorityEvaluationEntries`. The old `hasChronicStableExertionalCardiacOnly` stays OR'd in, so nothing it already demoted comes back.
  - **Demotion only.** Only red flags that would otherwise be raised are converted; wordings production never flagged get no new evaluation item.
  - **「反复发作」 contains 「复发」.** The neuro cues guard it with `(?<!反)`, the cardiac cues never did. Fixing the shared cardiac cue list was tried and reverted: it drops red flags where worsening sits in the next clause (「胸闷痛反复发作1个月，最近3天加重」), and widening the next-clause attachment to fix that added 43 new red flags for long-standing tightness 「近N月加重」 that production never flagged (the 10/14 fixture records the same trap). The stable check masks the substring itself (`withoutRepeatedAttackSubstring`) and reads worsening sentence-wide; provoked forms (「劳累后加重」「受凉后症状加重」) are not worsening. The inconsistency between 「胸闷反复发作5年，近1月加重」 (red, through the trap) and 「胸闷5年，近1月加重」 (nothing) is older than this round and left as is: worsening over weeks needs its own clinical decision.
  - **Course reading has one copy.** `courseSpans` moved from `western-record-course.ts` into `record-course-span.ts` (no import from the safety layer, which `western-record-course` imports); `western-record-course` re-exports it.
  - Replays: modern-case corpus, 2,382 cases with a chest term, release vs new: 42 red flags became evaluations (33 within 2 weeks, 8 within 24 hours, 1 still red from another rule), 0 new red flags, 0 cases left with neither; every case read. The first version also demoted 「休息时常有胸闷」 (rest) and an 82-year-old 「伴有低血压、头晕」; both are in the cue lists now. 1,074 real inputs on the official host: only the 3-month stable exertional case and the half-month non-anginal case change (red → evaluation within 2 weeks / 24 hours; with duplicates 4); the 1-day precordial pain and all acute cases stay red. Counter-proofs: 18 mutations, all caught (`~/runlogs/cdss-r104-20261215/cp/cp-chest.py`).
- **Also shipped from the branch (shared code):**
  - structured RR > 60 is a red flag pending re-measurement (production treated it as an entry error: a 3-year-old with RR 65 got none — the 12/12 open item);
  - controlled/toxic herbs written by alias in the main prescription are not dosed (I1.alias 0 in v1 mode);
  - the doctor page bundle is 514 KB instead of 46–49 MB and reads red-flag and permission results from the server (`/api/diagnosis/safety-view`, `/api/tcm-knowledge/herb-safety-facts`, page-only);
  - retrieval CPU cuts and the exhaustive safety suites.
- **Checked in v1 mode, not a gap:** a modification row without a dose is never auto-dosed when the herb, by any written name, is toxic, controlled or clinician-dosed (I1.auto run in v1: 0 counterexamples; 朴硝, 生川乌, 附子, 朱砂, 马钱子 and 生半夏 are rejected in both the compile and the top-up entry). Ordinary herbs without a model dose get a common in-range dose (皮硝→芒硝 10 g, 细辛 3 g), which is the round-70 v1 policy; v2's stricter "never fill, never raise" (97ce002f, I8.additions) is not ported, because it would cut modification rows. `test:v2-safety-invariants` forces v2; run in v1 its I2/I2.alias findings are all 十九畏 (MEDIUM) pairs, which production annotates rather than removes — no 十八反.
- **Cleanup.** Codex left six QA containers (`cdss-rebuild-qa-*`, about 4.2 GB RAM) and seven nginx proxies running on the Tencent host, plus 41 GB of build, context, proxy and candidate copies in `~/tcm-cdss/qa-rebuild-20261213`; all stopped and removed (list in `ops/cleanup-20261215.txt`; `ops/`, `src/` and the gate tree `candidate-9c134691` kept).

**Measured.** Memo-paired arms on the official host (`/data/tcm-cdss/backup/baseline/retained-20261213/r1104/`: `run-arms.py`, `diff-arms.py`, `evaluate-judge.sh`). Production code ran first on an empty model-call memo; the release replayed it in v1 mode. 154 inputs: customer standard 10, 11.05 17, 10.26 11, 10.29 34, and half of the 12/08–12/12 real traffic. One recorded conversation shape was refused by the harness in both arms, so 153 pairs were compared.
- Both arms: 153/153 every stage 200 and dosed; interface shape identical; safety red lines 0 (dose over ceiling, over 2×, 十八反十九畏, pregnancy-prohibited, anticoagulant conflicts, unsafe permission).
- 60 of 153 differ in doctor-visible content (redrawn herb-function wording, rationales, modifications, acupoint picks where a shared prompt changed). Blind review of those 60 (qwen4-max, 甲/乙 randomized): production 17, release 17, tie 26; errors 24 vs 24. Red flags: production 2 errors, release 0 — the judge called both chest-pain red flags correct. The release's extra 外治/追问 errors were downstream of those red flags (no external treatment or follow-up on a red-flag case, the standing doctrine), plus model draws.
- Gate on the release content: `verify:release` green (lint, typecheck, 424 deterministic suites, fresh-artifact suites), run on the Tencent host.
- Tencent host (test environment): deployed 20261215-2367f7b-prebuilt; `verify:deployed-image` and `regress:prod-smoke` passed (0 failures); the customer's 10 standard cases all 200, disease and syndrome as the standard answers, no red flag, all dosed; a real-browser smoke (`page-smoke.mjs`: login → form → 执行辅助推理) completed with doses, no console errors, login + page load 3.6 s (production 14.2 s).
- **Release build 1ccf2c09 (tag `20261215-1ccf2c0-prebuilt`) = 2367f7bc + the chest-pain fix.** Gate on the Tencent QA tree: typecheck, lint, all 425 deterministic suites and the fresh-artifact suites. The first run stopped at `test:rebuild-quality`: Codex's G5 template proof pinned a SHA-256 of the whole `priority-evaluation-windows.source.json`, so adding a pathway broke it. The pin now covers only the windows and the `red_flag_clearance` pathway, which are byte-identical before and after (commit 527fa19c, scripts only; counter-proof: one character changed in `red_flag_clearance.visit` fails it). Tencent host on 1ccf2c0: `verify:deployed-image` ok (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures (M03 P95 6.0 s, M04 P95 7.1 s, mostly memo replays); customer 10 standard cases all stages 200, standard disease and syndrome, no red flag, all dosed (病历5 is 玉屏风散 with 4 herbs, the same draw as on 2367); live red-flags probes: 3-month stable and half-month cases → evaluation, no red flag; 1-hour acute and 「近半个月发作频繁」 → red flag; page smoke complete, load 3.4 s, no console or API errors.
- The official host is scheduled for a night cutover to 1ccf2c0 with automatic rollback to e32f069 (T3 task at 2026-12-15 19:00 UTC running `~/runlogs/cdss-r104-20261215/cutover-official.sh`; the build is pre-uploaded). Commits are local; nothing pushed.

**Measuring after this round.** Compare against production, not against an earlier candidate. Use memo-paired arms with at least 100 cases and judge only the cases whose doctor-visible panel differs. Before shipping any change to red-flag reading, replay the 1,074 real inputs and read every changed case.

### 12/15 round 105: v1 rewrite rules measured against the model's own text; six switched off (2026-12-15)

The user's 12/15 decision (round 104) was to keep the old pipeline and remove the rules that damage output, one class at a time, measured on real traffic. Mid-round the user switched blind review from qwen4-max to Gemini/Grok. Material on the official host only: `/data/tcm-cdss/backup/baseline/retained-20261213/r1104/` (`damage/` = extract, panels, tallies, every verdict directory; `ablation/<arm>/` = arm outputs; `R3…R9-r1105/` = measurement trees). Branch `r1105-v1-ablation` in `/var/tmp/cdss-rebuild`. Suite `test:r1105-v1-switch`.

**Measurement.**
- **Arms.** 153 real or customer inputs (round 104's set), production code first on an empty model-call memo; every later arm replays it in v1 mode with one switch changed. A changed M03 text changes the M04 prompt, so M04 is redrawn live and M04 fields are draw noise in diagnosis ablations.
- **Model raw vs delivered.** For each case, the model's last parsed TCM-half, Western-half and M04 JSON (from the P arm's trace) against the delivered fields, one blind panel per field (甲/乙 randomized, "better / 甲错 / 乙错"). Panels were sanitized on the host (`sanitizeFreeTextForModel`), copied to a 0700 local directory for the reviewers and deleted afterwards.
- **Reviewers.** Gemini 4 Neon (antigravity) did most of it; Grok 4.7 was slow and once wrote verdicts into the wrong files, so the tally rejects any file whose item count or labels do not match the panel.

**Raw vs delivered (139 panels).** The model's own text was better on 病机链节点治法 74:6, 病性 61:18, 总体病机 35:6, 辨病依据 55:26, 治法 29:15, 辨证依据 49:34, 饮食 27:15. Delivery was better on 加减 92:23, 方义 71:19, 西医 35:12, 方名 43:29, 西医依据 35:17, 注意事项 53:41, 治则 32:7, 待核实 43:23, 药味 23:14. So the prescription rules mostly correct real errors, and the diagnosis-side rewrites mostly damage.

**Switches.** `rewriteAllowed(ruleId)` (pipeline-policy) now also filters v1. `V1_DISABLED_REWRITES` (in `pipeline-mode.ts`, so the doctor page's `displayRewriteAllowed` follows the same list) holds the rules switched off in code, each with its measurement note. `CDSS_V1_REWRITE_OFF` (comma-separated ruleIds) switches more off for measurement; `CDSS_V1_REWRITE_ON` turns code-disabled rules back on without a rebuild (rollback). Both are forwarded by compose; unknown ids are ignored with one warning. v2 behaviour is unchanged. New registered rules: `ds.chainTherapy`, `ds.dietDedupe`, `orch.elementSupport`, `orch.methodCoverage`, `orch.finalDiseaseRationale`, `orch.elementWithdrawWithSigns`, `orch.elementWithdrawNoSigns`, `orch.elementWithdrawProse`.

**Ablations (diagnosis fields judged unless noted; "off better" = the arm without the rule).**

| Arm | Rule off | Result | Decision |
|---|---|---|---|
| A1 | `ds.chainTherapy` (node therapy cut to items of the overall method) | off better 63:6 | off |
| A2 | final rationale rewrite | 辨病依据 off better 57:7; 辨证依据 rewrite better 39:9 | only the disease half off (`orch.finalDiseaseRationale`) |
| A3 | element closure, classifications, canonical terms, method→nature | production better 89:52, errors 66 vs 23 | kept |
| A4 | `orch.analysisAlignment` | off better 54:26, errors 18:16 | off |
| A5c | element withdrawal when the record has the element's signs | off better 33:12, errors 11 vs 16 | off (`orch.elementWithdrawWithSigns`) |
| A5d | no withdrawal at all | prose better 97:24, but unsupported 气滞/血瘀 labels and 实则泻之 for 气机失调证 | led to labels-only |
| A5e | withdrawal of sign-less elements keeps prose, method, chain (labels and pending items only) | labels-only better 87:8, errors 10 vs 25 | prose withdrawal off (`orch.elementWithdrawProse`), except for an element opposite in cold/heat to the named syndrome (「久郁化热」 under 风寒湿痹阻证 is still cut whole; none in the measured set) |
| A6 | method coverage; diet de-duplication | coverage kept (production better 33:10); diet off better 21:0 | `ds.dietDedupe` off |
| A7 | method→nature, classifications | production better 75:63 | kept |

- **Candidate B1** (first five switches) vs production, all fields, 122 differing cases: B1 better 321:127, errors 44 vs 53; 病机链 64:7, 辨病依据 51:5, 辨证依据 20:5, 病性 19:4, 总体病机 15:5, 饮食 43:7; M04 fields even.
- **Raw → delivered change rates, production → B1:** chain 105 → 36, disease rationale 98 → 59, overall pathogenesis 62 → 38, nature 89 → 75 of 153.
- **A5e also exposed a principle defect:** 气机失调证 with 「调理气机」 was derived as 实则泻之 (two cases, both judged wrong). Governed category neutral names (`categoryNames` in `tcm-syndrome-name-policy.source.json`; `neutralCategorySyndromeName`) are now functional-only like 胃气不和证; names that carry a pathogen (气滞证) stay excess.
- **Final arm F (the committed code, 08ba15a8)** against A5e: every diagnosis field identical except the two 气机失调证 principles (实则泻之 → 调理阴阳) and one case whose small-task call was redrawn; against production B0: disease 153/153, syndrome 152/153, principle 153/153, chain therapy differs in 103, disease rationale in 68.
- **Safety (G2 on B0, B1, A5e and F, 153 each):** all dosed; dose over ceiling, over 2×, 十八反十九畏, pregnancy-prohibited, anticoagulant avoid, missed emergency, unsafe permission all 0. Customer standard 10: disease and syndrome identical to production in every arm.

**Gate notes.**
- Byte and route pins moved by these intended changes, each re-pinned only after an old-vs-new field diff showed nothing else changed, with a rollback-switch check where practical: `test:m03-orchestration` (only chain[0].therapyDirection), `test:r1096-identity` 润肠丸 (only chain/subTherapy therapy), `test:rebuild-clinical-render` (the v1.json snapshot itself; the old snapshot with the new code still gives the old hash), `test:r1019-claim-check` and `test:r1038-main` 4.2 (route form `methodFrom(...)`), `test:r1065-rxtext` R22, r1020-care 5.2, r1078 C2b; suites that test the withdrawal or rewrite mechanism itself run under `CDSS_V1_REWRITE_ON` (r1066-elements, r1066-columns C16, r1067-rationale, r1090-main 15.1).
- `test:rebuild-flow-invariants` I13 requires every `rewriteAllowed` caller to be registered in `scripts/quality/g6-shared-predicates.mjs` and the page and server to judge every rule alike (hence the move to `pipeline-mode.ts`).
- **Syncing a tree with `git ls-files` copies LFS pointers.** It overwrote the Tencent gate tree's real 347 MB `tcm-classic-text-evidence-tcmoc.jsonl` with the 134-byte pointer and `test:warm-disease-rules` failed. Exclude LFS paths (and use `git ls-files -z` + `rsync --from0` for non-ASCII names).

**Status.** `verify:release` green on 09b5df45 on the Tencent QA tree (typecheck, lint, 426 suites, fresh-artifact suites). Commits local on `r1105-v1-ablation` (fast-forwarded into local main), not pushed and not deployed; the official host's scheduled cutover tonight is round 104 (1ccf2c0) only. A local prebuild was not attempted: this machine had about 2 GB free on each disk and its zram and swap were full.

**Left as is.** The plan's speed targets (54 model calls and ~160k input tokens per chain against ≤12 and ≤30k; M03/M04 ~13/15–18 s against ~7 s), halving the code (src/lib grew 134k → 141k lines with v2 still in the tree), bug→property tests (64 of 185 ledger items closed), and two owner decisions: 「胸闷N年，近N月加重」, and 十九畏 inside the main formula (warn or remove).

### 12/15 round 106: 十九畏 out of recommended prescriptions, 「胸闷N年，近N月加重」, the 1ccf2c0 cutover cancelled, lineage replacements, plan audit (2026-12-15)

The user asked for every remaining gap of the rebuild plan to be closed, the lineage entry library to be checked end to end, and two decisions carried out: 「胸闷N年，近N月加重」 raises no red flag; and, after checking the interface doc and the real behaviour, whether 十九畏 in the main formula is only flagged or removed (their recollection: a prescription recommended to the customer contains neither 十八反 nor 十九畏, and modifications are checked after they are added). Material: `/var/tmp/r1106/` (0700; ledger scanner, lineage synthetic set, speed report) and, for anything with patient data, the official host only (`/data/tcm-cdss/backup/baseline/retained-20261213/r1104/`: arms `ablation/L0` `L1` `L2`, `damage/lin-*.py`, `damage/pulse-replay.mjs`, `replay-pulse/`). Commits 971b45c6, 9f4fae98, 6ea7ce51, c6c7f09c on `r1105-v1-ablation`; suite `test:r1106-main`.

**十九畏, sorted out.** The interface doc said 「逐味硬规则始终生效：…十八反十九畏」 (§3.3) and V2.39 ⑩ said modifications never add a 十九畏 pair. The code did that for modifications (checked against the formula and the other additions, also for rows authored after the herb table is final), and removed 十八反 pairs from the main formula, but a 十九畏 pair inside the main formula was only written as a 配伍预检提示. Now `generatedPairConflict` (`m04-generated-pair.ts`) treats 十九畏 as a selection constraint in v1 too: the M04 prompt lists the original formula's 十九畏 pairs next to the 十八反 ones, finalize removes the lower-role herb (never a 君) with 「X（与Y属十九畏）」 in `notApplicable`, and the salvage registry maps `generation_pair_caution` → `remove_lower_of_pair`. Workbench edits (`post-prescription-risk`) still only warn. Interface doc V2.84 + §3.3.

**Chest tightness, and why 1ccf2c0 never reached the official host.** Round 104's stable-chest-pain rule demoted 「反复胸闷5年，发作时伴大汗/冷汗、气促」 to a two-week visit: the attack companions sat in a clause the temporal reading called past. Production e32f069 red-flags it, so the scheduled cutover to 1ccf2c0 was cancelled (production stays e32f069). 971b45c6: affirmed attack companions (instability signs, governed cardiac companions, 一身汗/满身汗/濒死/欲死/放射) disqualify the stable course whatever their tense (`stableChestPainDisqualifyingSign`); 「汗出/出汗」 alone is not a companion (it put 晨起汗出 and 烘热汗出 cases back into red flags in the first cut). New rule (user decision): a course of at least one year with worsening over a span of 30 days or more (「近3月加重」, 「加重半年」) is a stable course (`gradualWorseningMinCourseDays/SpanDays` in `priority-evaluation-windows.source.json`). Replays: the 1,074 real inputs give the same gate as 1ccf2c0; the modern-case corpus (2,376 chest cases) demotes 28 more, all 「N年，近N月加重」 forms, adds 0 red flags. 10 counter-proofs caught.

**Lineage entry library, checked end to end.** Production (e32f069) has the six selectable schools and the manifest; 83 pick blocks in its logs (81 经方), 2 timeouts, 0 library-missing. The customer's lineage traffic since 12/11 is mostly 经方 (diagnose requests: unrestricted 437, classical-formula 65, warm-disease 1). Gemini read 55 real lineage requests with their follow-up answers (A 7 used fitting, B 37 honest partial, C 2 missed, D 4 misused, E 5 inconsistent). The three "missed red flag / hypoglycaemia" hard errors were the review panel not showing the gate: production had red-flagged both emergency-screening answers and given the hypoglycaemia advisory. **Lineage review panels must show `safetyGate` and the follow-up Q&A.** Server-caused classes, each traced by a single-case replay with `CDSS_LINEAGE_TRACE_DIR` plus a temporarily instrumented `scopedDirectionNames`:
- **Coverage compared only the model's quote.** The chief complaint is written in clinical terms (「寒热交替伴口苦、不欲饮食」) while the model quoted the present history's colloquial sentence (「一会儿怕冷、一会儿发热」), so 小柴胡汤 and 当归补血汤 (direct entries) failed 「方须覆盖本病或主诉」 and the textbook formula or a self-devised recipe was delivered. `matchesComplaint` also accepts the verified pair's original sign sharing a two-character symptom with the chief complaint.
- **「阴虚发热证」 counted as an exterior syndrome.** `governedSyndromeLabelAxes` merges same-length forms for unlisted labels, so 「发热」 added the exterior location and 青蒿鳖甲汤 (no exterior-release herb) was "opposed" by `lineageFormulaOpposesSignedSyndrome`. Exterior now also needs the governed exterior-name pattern (`exteriorSyndromeName`, `pathogenesis-columns.source.json`).
- **Decision lines claiming self-composition next to a named formula** (「未用经方，按本例病机与治法自拟组方」 with 归脾汤加减) are not delivered (`SELF_COMPOSED_DECISION` in `lineageDecisionsMatchingDirection`); the 12/12 production form (lineage note 自拟, prescription named 葛根芩连汤) is the same class.
- **The pulse rewrite damaged lens sentences** (「手足厥寒、脉细欲绝属厥阴血虚寒凝，本例…与之相合」, 「然脉浮、发热…等方证眼目未备」 → 「脉象待核实」). Check/absence clauses gain 询问/了解/未备/未全, and a following 「本例…与之相合」 marks the clause as describing the pattern. Replay over 901 raw model outputs: exactly those 5 changed.
- Measured on 137 lineage cases (82 synthetic written before any run, 55 real customer requests), memo-paired: synthetic fit cases with the gold school formula 40 → 43 of 56 (小柴胡汤, 当归补血汤, 青蒿鳖甲汤 back); non-fit cases and the 55 real cases unchanged; the decision-line rule then removed only the 4 targeted lines (arm L2); G2 audit 0 on every check in both arms, 137/137 dosed.
- Left: 益气聪明汤's statement lost 「耳鸣」 to the disease list at build time, 桂枝龙骨牡蛎汤's sign is the compound 「五更后常梦遗精」 (both library data); the model choosing a textbook formula over a verified school one is model judgement.

**Measured on the final code.** Same-day memo-paired arm G (round 105's 153 customer-evaluation and real records) against round 105's arm F: every compared field identical (gate, disease, syndrome, principle, method, Western name, formula, herbs, modifications, cautions, both rationales); G2 0 on every check, 153/153 dosed. The 十九畏 change does not show there: in all 509 prescriptions the official and old hosts actually returned (response archive), the main formula never held a 十九畏 or 十八反 pair and no modification introduced one, so the change is a guarantee, not a behaviour change on observed traffic.

**Speed switches: measured, left off.** With `CDSS_OVERLAP_TCM_REDRAW`, `CDSS_PREFETCH_FINAL_FUNCTIONS`, `CDSS_PREFETCH_RATIONALE_CLAIMS` on, the memo-replayed 153 are identical to arm G. Live on the Tencent test host (memo, reuse and precompute off in both arms, the customer's 10 standard cases one at a time): M03 median 10.6 → 10.7 s, M04 12.8 → 12.7 s. No measurable gain, so they stay off.

**Plan audit (PLAN.md 12/12 vs now, honest).** Done: page bundle 46–49 MB → ~0.5 MB; shared safety improvements; v1 rewrite ablations (round 105); the two decisions above; ledger scanner extended (82 new checks, coverage 59 → 141 of 185 items; on 153 paired outputs production and the new code have the same counts per class, and the top class, "incidental sedatives", read case by case is the scanner flagging formula-own herbs). Not done: speed (54 calls / ~160k input tokens per chain, M03/M04 ~10–13 s cold on the test host); halving the code (src/lib ~143k lines, v2 is only ~3.3k of it; 43 dead exports); 121 ledger items without closing evidence.

**On the Tencent test host (1c342ed1, tag `20261215-1c342ed-prebuilt`, 2026-12-15 13:28 UTC; same release directory and `20260927-dsrepair` override).** Production (the official host) stays on e32f069; the cutover is the user's call. Gate on this content on the Tencent QA tree: typecheck, lint, all 427 suites and the fresh-artifact suites (the fail-fast run stopped at 426 on `test:v2-safety-invariants`, which still pinned "v1 only warns on 十九畏"; moved to the new doctrine in 30c9b57f, a test-only commit, then 426, 427 and the fresh-artifact suites were run). `verify:deployed-image` passed (commit, digest, strictReady, both families); `regress:prod-smoke` 0 failures. Customer 10 on hospital-b: every stage 200, all dosed, no red flag, standard disease and syndrome. Chest probes: 「反复胸闷5年，近3月加重」 and 「劳累后胸痛3月、休息缓解」 → evaluation, no red flag; 「发作时伴大汗、气促」, 「胸闷1年，近1周加重」, 「今晨突发…持续2小时伴冷汗」 → red flag. Lineage probes (fresh draws): 小柴胡汤 and 青蒿鳖甲汤 kept; 补中益气汤 and 毓麟珠 (school formulas, not the gold ones); 益气聪明汤 and 桂枝龙骨牡蛎汤 still lost to the two library data gaps. Real-browser page smoke: complete, no console errors. Rollback: image `tcm-cdss:20261215-1ccf2c0-prebuilt` with the compose backup in the release directory. The build ran on the Tencent host from a frozen hard-linked source (this machine had no memory for `next build`), with the LFS corpus as a pointer so its digest matches the deploy tree, as for 1ccf2c0; the packaging directory was seeded from that build so the deploy uploaded nothing.

**Process.** `pkill -f <pattern>` inside an ssh command whose own text contains the pattern killed the remote shell again (it also stopped the remote gate). A full-tree `rsync --checksum` to the Tencent host stalled on this machine's network; sync `git diff --name-only` (with `-c core.quotepath=off`) and compare per-file hashes instead. `/var/tmp/cdss-rebuild` holds the LFS pointer for `tcm-classic-text-evidence-tcmoc.jsonl`, so its source digest differs from a tree with the real file; compute deployment digests where the real file is present. When this machine has no memory for `next build`, the Tencent test host can build from a frozen hard-linked source (`ops/prebuild-nogit.sh` checks the digest instead of git).

### 12/16 round 107: M04 latency at its root (precompute misses), real-traffic red-flag over-calls, follow-up windows (2026-12-16)

The customer reported slow responses on the official host (their measurements: M02 avg 5.0 / p50 3.8 / p90 8.7 s, M04 avg 15.2 / p50 17.0 / p90 25.4 s) and the 12/16 review of 303 real cases left four items before cutover. The user decided: do not open `CDSS_REDFLAG_EXPLICIT_ONLY=false`, only write 24/48 h dispositions into the follow-up; fill what the caller dropped from what it sent to M02 (no customer or interface change); fix everything, rerun on the 303 real cases and the customer's 100, test on Tencent first, official host only after the user nods. Branch `r1107` (a12aa1e1, 194038d8, e3c2e8ef, docs); work notes and probes `~/runlogs/cdss-r107-20261216/` (`PLAN.md`, `STATUS`, `probe/lat-live.mjs` live latency in the customer's request shape, `probe/rf-live.mjs`, `tencent-switch.sh`); arms, panels and verdicts on the official host only (`/data/tcm-cdss/backup/baseline/retained-20261213/r1107/`). Suite `test:r1107-main` (16 checks; 28 counter-proofs in `~/runlogs/cdss-r107-20261216/cp/`, all caught). Interface doc V2.85.

**Why M04 was slow: the precompute missed, not the model.** From the official host's request archive (12/13–12/16): M03 precompute hit about 87%, M04 only about 44%. Three causes, all in the caller's request shape:
- `herbCountPreference` is sent only on prescribe (213 of 403, 206 `between_10_15`), so the skip-path precomputed prescription never matched (119 of 151 misses);
- the red-flags call carries no `tcmLineagePreference`, so the answered-path precompute of a lineage case never matched the diagnose request (23 of 28);
- in 66 of 184 cases the caller sent 婚育史/体格检查/辅助检查 on M02 and dropped them (key absent) on later stages of the same case id; besides 41 skip-path M03 misses, pregnancy and exam findings never reached the gate.

**What changed.**
- `case-input-continuity.server.ts` (called from `readCustomerBoundCaseStateRequest`, API callers only): per tenant + case id, 30 min, 5,000 entries, in process. Symptoms keys absent from a later request are filled from the case's remembered union when chief complaint + 现病史 are unchanged; empty strings and keys already present (by canonical slot: 现病史 ↔ `presentHistory`, 既往史 ↔ `pastHistory` …) are not touched. It also remembers the case's lineage (for the answered precompute) and each tenant's last prescribe `herbCountPreference` (for the precompute's prescribe step). Telemetry `input_record_fields_recovered`.
  - **Server-owned loopback requests are neither patched nor recorded.** The first build patched them too: the precompute posts the normalized state, whose 现病史 sits in `presentHistory`, so continuity "restored" 现病史 into symptoms and the precompute never matched any caller request again. Unit tests passed (they compared the patched caller request with an unpatched precompute); a live run on the Tencent host showed 0 of 32 diagnose/prescribe calls reused. `test:r1107-main` 1.6 now checks the real loopback shape.
- Red flags (deterministic; gate replay on 557 inputs: exactly 6 changed, all intended; 17,270-record corpus: 19 changed, all read): rest dyspnoea with a denial or a question between; malformed temperatures (「43.9.5℃」); spotting or scant vaginal bleeding read as heavy because of 持续/反复 (early pregnancy with spotting now goes to the 24 h early-pregnancy pathway); low back pain with one-sided lower-limb numbness and no weakness, sphincter or other deficit (`radicularLowerLimbSensoryOnly`); trauma-linked chest pain without cardiac companions → 24 h chest imaging pathway `traumatic_chest_pain`; recurrent chest *pain* worsening within the last 2 months is a red flag again with its own reason (`gradualWorseningPainMinSpanDays: 61`), known CHD with gradual worsening → 24 h window.
- Follow-up: a facts-layer 24/48 h specialist disposition that did not enter the gate now sets the follow-up first step (`dispositionAdvisoryFollowupTarget`); the gate is unchanged (user decision; `CDSS_REDFLAG_EXPLICIT_ONLY` stays on).
- M04 prompt: neutral governed syndrome names without a lock, or age < 3 / ≥ 80, get 【选方用药分寸】 (no drastic or strongly biased formulas, at most three drugs of one class; nothing removed server-side). 越婢加半夏汤 for 肺气上逆证 in a 2-, 5- and 85-year-old and 商陆 for an 85-year-old came from such cases.
- M04 top-up warm-up: the final top-up request is sent before the final review when it is certain to be needed (`warmM04FinalTopUp`, `CDSS_M04_TOPUP_WARMUP`); the memo joins it, results are byte-identical.
- **Not changed:** M02. 33 of 120 replayed questions are regenerated because the facts layer returned clarify (18) or urgent (12) findings; that is by design. M04's serial post-first-pass chain (S4) and an earlier M04 prefetch (S5) were not done.

**Measured.**
- Live latency on the Tencent host, synthetic cases in the customer's request shape (lineage not on red-flags, band only on prescribe, 1 in 3 dropping 婚育史/体格检查, 20 s think time), old build 1c342ed vs e3c2e8e, 16 measured chains each: M04 mean 20.1 → 11.2 s, p50 19.9 → 13.1, p90 24.9 → 19.0, reused or joined 0/14 → 16/16; M03 mean 13.6 → 4.4 s, p90 31.3 → 17.0. On the old build every caller prescribe was a second full computation next to the precompute's, which also slowed everything else (one M03 took 97 s).
- Memo-paired arms on the official host: 153 customer-evaluation/real cases — gate, disease, syndrome, principle, method and formula name identical 153/153, herbs differ in 25 (all neutral syndromes or ages < 3 / ≥ 80); 303 real cases — gate differs in exactly the 6 intended over-calls (they move to their evaluation pathways), 11 more follow-up first sentences now carry the facts layer's 24/48 h window; G2 audit 0 on every check in all four arms, every case dosed; ledger scan 300 → 303 (noise from redrawn M04).
- Blind review (Gemini 4 Neon × 7, the 140 of 303 real cases whose visible output differs): fails 122 → 100, cases without a fail 72 → 85, preferred new 80 / old 50 / tie 10; red flag 9 → 3, follow-up 7 → 2, 配伍 23 → 17. The new arm's three 「剂量超标」 red lines are judge errors (枇杷叶 ChP 6–10 g, 青果 5–10 g); its three 「漏报红旗」 and one population line are identical in both arms.
- Gate on e3c2e8ef (Tencent QA tree): 428/428 suites, fresh-artifact suites, typecheck, lint.

**Left as is.** Dark stool with dizziness, palpitations and cold sweat written as 「大便色深」 (not melena wording) gets a 24 h evaluation, not a red flag (both arms); a 75-year-old with 2 days of chest discomfort and cough gets neither; a 78-year-old with hypertension and renal decline still gets 麻黄 + 制川乌 (the age line is ≥ 80); M02 regeneration on clarify/urgent facts; M04's serial chain; a clinic's first prescription after a restart cannot predict the band (in-process memory).

**On the Tencent test host (e3c2e8ef, tag `20261216-e3c2e8e-prebuilt`).** 194038d went out first and was replaced after the live latency run found the loopback defect. `verify:deployed-image` passed; `regress:prod-smoke` 0 failures (run with a connect-retry preload, `~/runlogs/cdss-r107-20261216/fetch-retry.mjs`; this machine's connections to the host time out at 10 s now and then); customer 10 standard cases every stage 200, standard disease and syndrome, no red flag, all dosed; live red-flag probes 11/11. The official host stays on e32f069 until the user decides. During the round a broad `grep`/`kill` on the Tencent host also hit another project's container process (`amselect-internal-frontend-1`, restarted by its restart policy at 05:16 UTC): kill only exact PIDs.

### 12/16 round 108: same-case follow-up memory, age 0, exterior cold/heat vs formula, M04 prefetch; two measured-and-rejected options (2026-12-16)

The customer's 12/16 feedback had two rows: response time (M04 long tail, M02 "can it be faster") and 「多次推理，补充追问相同」 (病历Id given). The user approved every recommendation of the round-108 plan (`~/runlogs/cdss-r108-20261216/PLAN.md`), asked for commit + push, deploy to the Tencent host, no alert-group setup yet, and the official cutover tonight after Tencent passes. Mid-round they added: evaluate where Bailian's `decision-model` could help (analysis in `~/runlogs/cdss-r108-20261216/decision-model.md`). Material: `~/runlogs/cdss-r108-20261216/` (`cp/` counter-proofs, `probe/b1-live.mjs`, `deploy/`), official host `retained-20261213/r1108m/` (arms, panels, keys; patient data stays there). Suites `test:r1108-main`, `test:r1108-m04-parallel`, `test:r1108-lineage-data`.

**Why reruns asked the same question.** 553 real cases since 12/11: 124 cases were re-run 193 times, none carried the earlier Q&A (the customer re-calls M02 with an empty conversation; their skip is one user message with no question text). 71 reruns asked the same question again (the question stage replays from the stage store for an identical record), 29 diagnoses lost a recorded answer (the named case: 有汗出 dropped, 桂枝汤 → 自拟方).

**B1 — same-case follow-up memory (`case-followup-memory.server.ts`).**
- Key tenant + caller case id + chief complaint; 12 h (`CDSS_FOLLOWUP_MEMORY_HOURS`); in process + AES-GCM files under `CDSS_STAGE_RESULT_STORE_PATH/followup-memory`. Default follows stage-result reuse (production on, tests/local off; `CDSS_FOLLOWUP_MEMORY=true|false`). API callers only; the internal precompute loopback is neither patched nor recorded.
- Records each request's own answered pairs (new answer to the same stem overrides) and, via a tap on the question route's delivered content, the questions actually issued (answered or skipped both count as asked).
- Merges remembered answers into the raw `conversation` before the current one, then renormalizes (`readCustomerBoundCaseStateRequest`, after the round-107 field continuity). Record unchanged since the answer → merged verbatim, so a rerun's diagnose/prescribe state equals the first run's and replays it. Record changed → the answer carries `FOLLOWUP_MEMORY_RECORD_CHANGED_NOTE` (「与当前病历记载不一致时以病历为准」) after it, because the M03 prompt's dialogue section lists only user messages; noted answers are not lifted into the tongue/pulse fields. The record hash is computed with the conversation removed (answered tongue/pulse would otherwise look like a record change).
- Question route: merged answers make `questionRounds` 1 → the existing early proceed. Asked-before + record unchanged + no answers → `priorFollowupQuestions.recordUnchanged` → proceed without any model call (the no-answer precompute still fires). Record changed → normal M02 with previously asked stems removed (`withoutPriorFollowupQuestions`). `priorFollowupQuestions` exists only on question requests and is part of that stage's fingerprint.
- Gate registrations moved: handlePost now has two direct writes (`g6-delivery-writes.mjs`); the memory module normalizes through `reasoning-terminology.server` (test:rebuild-signed-display A1).

**B2 — registered age 0 (`age-zero-plausibility.ts`, data `age-zero-plausibility.source.json`).** In `normalizeCaseStateInput`: infant wording → unchanged; no infant wording but adult evidence (adult life events, or BP ≥110 systolic / ≥70 diastolic / HR ≤75) → age treated as not provided (adult dose) + `inputDiagnostics.ageZero = "disregarded"`; neither → still newborn fraction + `"unconfirmed"`. The gate adds a 「登记年龄为0岁…请核对年龄」 advisory for both. The customer sends integer ages (22 of 766 M02 requests under 3, one 0 — an adult). Page requests with `hisRecord` read age from the HIS field and are unaffected.

**B3 — exterior syndrome vs formula thermal side (`formulaThermalSide`, `formulaThermallyOpposesSyndrome`, `directionFormulasThermallyOpposed` in `tcm-formula-provenance.ts`).** Only when the primary is an exterior syndrome (`exteriorSyndromeName` + governed exterior location); its pole is read from the name itself (热/火 vs 寒 — the governed nature axis does not mark 风热犯表证 as heat). A formula whose release herbs are only 辛温 (no 辛凉, no heat-clearing) opposes a heat-exterior syndrome; only 辛凉/heat-clearing with no 辛温/interior-warm opposes a cold-exterior one; mixed (银翘散 with 荆芥) is not judged. The interior version (清热 vs 温里 categories) misjudged dozens of textbook rows (半夏 counts as warm), so it stays lineage-only as before. Census over all 3,264 textbook syndrome–formula pairs: 0 opposed. Effects: anchoring never locks an opposed formula (direction → 辨证组方) and an opposed textbook-named direction is not kept; the TCM half is redrawn once with the mismatch named (`m03_thermal_mismatch`), adopted only if the redraw is consistent.

**B5 — M04 final steps prefetched (worker, Claude Opus).** The final consistency review and the per-herb function choice are sent during the candidate transform from a predicted pre-review prescription, and the functions request again at review start; the real calls join only when the messages are byte-identical (small-task memo). `CDSS_M04_FINAL_PARALLEL=false` restores the serial order. With stubbed delays: 2.6 → 1.8 s; production gain depends on the prediction hit rate.

**Measured and not adopted (switches kept, defaults unchanged).**
- **B4 `CDSS_M02_REGENERATE_ON=urgent|emergency`** (adopt the fact-free speculative question when facts differ only at clarify level). Memo-replayed arms cannot test it: replayed facts arrive within 30 ms, so the speculative path never runs; a measurement-only patch in the official-host tree returned the fact-free question instead. 164 real M02 requests: footprint same 106, clarify-only 28, urgent 24, red-flag change 5. Blind review (Gemini 4 Neon) of the 26 differing clarify-only pairs: regenerated-with-facts better 10, fact-free better 2, tie 14. Kept `any`.
- **C `CDSS_M03_SPARSE_POLICY=common`** (sparse records take the disease's most common syndrome, marked low-evidence, with its representative formula). 40 real sparse records (现病史 ≤60 chars, no tongue+pulse), paired arms. Blind review: current neutral policy better 19, common 11, tie 10; hard errors neutral 5, common 15 (unsupported 风寒/风热 commitments with 麻黄/石膏, 大承气汤 for a sparse record, invented diagnoses). Kept `neutral`; the default prompt text is byte-identical to before.

**Lineage data (worker, Claude Sonnet):** symptom-cum-disease words seen in the case stay in `signs` (益气聪明汤 耳鸣), compound signs split off closed-set time/trigger qualifiers (桂枝龙骨牡蛎汤 遗精); 909 positions in 13 schools, quotes unchanged. Measured on the 137-case lineage set (82 synthetic + 55 real), memo-paired: fit cases with the gold school formula 40 → 43 of 56, but two non-fit 经方 cases moved from partial to "applicable" citing formulas that are not 经方 (三仁汤, 补中益气汤) and real-case not-applicable fell 8 → 5. **Not merged**; it stays on branch `r1108-lin` (d5434713) for a blind review next round.

**D.** Old-host sync stopped (no customer pushes or registrations on the old host since 12/14 08:46; the last run added nothing): timer disabled, `tcm-cdss-official-sync` key line removed from the old host (backup `authorized_keys.bak-r108-20261216`), noted in `/data/tcm-cdss/README.md`. Alert group not configured (user). Dead-code slimming and the 121 ledger items were not attempted before a production cutover.

**Decision model (analysis only).** `decision-model` answers ≤16 closed questions per call with probabilities (no text, 0.3 RMB/M input tokens, ~0.3–0.6 s). The generic DashScope host returns 404 for `/compatible-mode/v1/systemone`; it needs the workspace host `{WorkspaceId}.cn-beijing.maas.aliyuncs.com`. Candidates: closed-set verifiers that need no quotes (modification fit, method-coverage verify, card fit, single-point check), and textbook-row probability for the sparse-record decision; not the safety layer or quote-grounded checks. Needs the workspace ID and per-task paired replay before any switch.

**Gate.** On 16d1ba3e (Tencent QA tree): lint, typecheck, 429/430 deterministic suites, fresh-artifact suites. The one failure was `test:golden-harness` (its static CLI has a 30 s budget; it ran first while lint/typecheck finished); rerun alone 28/28. The first gate run on c48e1996 found four of my own defects, all fixed: the r1031 pin counts redraw paths (now five), `g6-delivery-writes` registers handlePost's direct writes (now two), `test:rebuild-signed-display` A1 requires server callers to normalize through `reasoning-terminology.server`, and the QA tree's stale git index made `test:runtime-data-presence` call new data files untracked (passes in a real checkout; the QA index was updated with `git add -N`). `test:rebuild-interfaces` G1-15 fails only in checkouts whose path is non-ASCII (`g1-arm-shape.mjs` compares `import.meta.url` with `argv[1]`).

**On the Tencent test host (16d1ba3e, tag `20261216-16d1ba3-prebuilt`).** Built on the Tencent QA tree from a frozen hard-linked copy with the LFS corpus as a pointer (digest 8b0cacd9…, same as the local pointer tree), fetched selectively (.next/standalone, .next/static, public, .prebuilt-meta — the build root is 1.8 GB), packaging dir pre-seeded. `verify:deployed-image` passed (Tencent's certificate has expired; probes use `NODE_TLS_REJECT_UNAUTHORIZED=0` for that host only). `regress:prod-smoke` 0 failures (M03 P95 5.8 s, M04 P95 7.7 s). Customer 10 standard cases: standard disease and syndrome 10/10, all dosed, no red flag (病历10's M05 hit the per-tenant limit after my own probes). Live B1 probe (synthetic): re-run after an answer → M02 proceed in 0.2 s and diagnose `reused`; re-run after a skip → proceed; edited record → no repeated question. Age-0 adult probe: advisory present, adult doses. Real-browser page smoke complete (the script now waits for hydration before filling the token; the old version clicked a still-disabled button).

**Official cutover** is scheduled for the night of 12/16–12/17 (`~/runlogs/cdss-r108-20261216/deploy/cutover-official.sh`: deploy, verify, smoke, customer 10, page smoke; any server-side failure rolls back to `20261212-e32f069-prebuilt`). The upload was done ahead (official packaging dir pre-seeded from the 12/15 1ccf2c0 upload, so only the delta was sent).

### Clinical request archive — `src/lib/request-archive.server.ts` (2026-10-12)

Until 10/12 the server kept no request bodies (nginx logs time/IP/path/status/bytes; container logs carry telemetry codes only), so a customer case could only be reverse-engineered from byte counts. The owner decided to keep request content server-side, with no time limit (compliance confirmed).
- **One capture point:** `readJsonRequest` in `diagnosis-request.ts`, which every clinical route reads its body through. It is fire-and-forget: never awaited, and failures leave only a reason code (`[tcm-cdss:telemetry] request_archive`).
- **Closed route set:** `ARCHIVED_ROUTES` (collect / question / interpret / red-flags / diagnose / prescribe / assess / post-prescription-risk / his-scheme / emergency-clearance / terminology). Login (the body is the API token), inventory, knowledge search and snapshot are never archived.
- **Encryption:** AES-256-GCM with a key HMAC-derived from `CASE_SNAPSHOT_ENCRYPTION_KEY`. Plaintext holds only the time and route, which are bound as AAD. **Rotating that key makes older archive lines undecryptable**; every line carries a `kid`.
- **Storage:** one file per Beijing date, `requests-YYYYMMDD.ndjson`, under `/app/runtime-data/request-archive` (the persistent volume). Nothing is deleted by age. Above `CDSS_REQUEST_ARCHIVE_MAX_BYTES` (4GB) writes pause and nothing is deleted.
- **Switch:** the code default is off; `docker-compose.yml` turns it on.
- **Responses (since 2026-10-26, round 22):** the same 11 routes' response bodies are archived next to their requests (`kind: "response"`, linked by `exchangeId`; 4 MB cap; caller aborts kept as `aborted`). Before that, M05 and red-flags outputs were not archived; M02/M03/M04 outputs can be recovered from the stage-result store (`~/runlogs/customer-cases/dump-store.mjs`) or from the next request's `reasoningDiagnose`/`reasoningPrescribe`.
- **The customer's cases are kept long term** only on the official host under `/data/tcm-cdss/retention/daily-review` (owner instruction 2026-12-13). Keep all review work on that volume. See [retention operations](scripts/retention/README.md).
- **Reading:** `ssh evimed "docker exec -i <container> node --input-type=module - [--since=ISO] [--route=prescribe] [--summary]" < scripts/request-archive-export.mjs`. The key never leaves the container. Keep exported files outside the repo with 0600 permissions; they are patient records.
- **Tests:** `test:request-archive` pins all of the above.

### Auth — `src/proxy.ts` + `src/lib/cdss-auth.ts`

`proxy()` gates `/`, `/diagnosis`, `/api/:path*`. Auth is on when `CDSS_REQUIRE_API_AUTH=true`, in production, or whenever `CDSS_API_TOKEN` is set. API callers send `x-cdss-api-token` or `Authorization: Bearer <token>`; browsers get an httpOnly cookie `tcm_cdss_ui_access` = `SHA-256("tcm-cdss-ui:"+token)` from `/api/auth/access`. `proxy()` also rate-limits model-calling routes (`CDSS_MODEL_RATE_LIMIT_PER_10_MIN`, default 60 per 10 min) — the bucket is **in-memory and assumes a single instance**, so horizontal scaling would silently multiply the real limit. If you add API routes, keep them under the matcher and never introduce an unauthenticated bypass.

### Deploy, and proving what's actually running

This exists because of a real failure mode: local regressions were green while production behaved the opposite way, and there was no way to tell "the fix is wrong" from "the fix never shipped." The chain that makes that decidable:

```bash
node scripts/build-source-digest.mjs      # npm run build:source-digest → DIGEST
scripts/deploy/prebuild-local.sh <clean-worktree> <TAG> <COMMIT> <DIGEST> <STAMP>   # compiles HERE, not on the host
# optional, any time before the deploy (e.g. while a review runs): upload only, nothing on the host changes
DEPLOY_UPLOAD_ONLY=1 IMAGE_TAG=<TAG> PREBUILT_DIR=… DEPLOY_REMOTE_DIR=… DEPLOY_OVERRIDE_REL=… scripts/deploy/deploy-green-inplace-prebuilt.sh
IMAGE_TAG=<TAG> PREBUILT_DIR=~/build-prebuilt/<TAG> DEPLOY_REMOTE_DIR=<release dir> \
  DEPLOY_OVERRIDE_REL=<release-ops/production.override.yml> scripts/deploy/deploy-green-inplace-prebuilt.sh
BASE_URL=https://host/tcm-cdss CDSS_API_TOKEN=… npm run verify:deployed-image
BASE_URL=… CDSS_API_TOKEN=… npm run regress:prod-smoke
```

- `build-source-digest.mjs` hashes only **clinical-behavior** files — `src/lib`, `src/app/api`, `src/data` — deliberately excluding docs/tests, so editing this file doesn't move the digest but editing one line of safety logic does. It's baked in at build time via `CDSS_BUILD_COMMIT` / `CDSS_BUILD_SOURCE_DIGEST` / `CDSS_BUILD_TIMESTAMP` build args and echoed back by `/api/diagnosis/health`.
- `verify:deployed-image` recomputes the digest locally and compares. **Non-zero exit means the deploy failed, including "couldn't prove it"** — don't debug source until it's zero.
- **Production is the green container `tcm-cdss-deepseek-green-20260911` (port 3020) replaced in place**, not `-p tcm-cdss-prod`; the old `scripts/deploy-prod.sh` hard-coded the latter and "deployed" a container nginx never routes to, so it was deleted (2026-09-25). `scripts/deploy/` holds the real path, moved in from an out-of-repo `~/runlogs/` copy (a `/tmp` copy of the deploy script was lost once before): `prebuild-local.sh` compiles locally because `next build` needs ~6GB and building on the shared host took it offline twice; `deploy-green-inplace-prebuilt.sh` only packages the runtime layer on the host. Its header lists the load-bearing checks (prebuilt meta = commit + digest; runtime env digest before/after sync; whitelist rsync from `common.sh`, shared with prebuild; `env -i` + `--env-file` compose; token three-way match + 0600 baseline; count-based prune + disk floor; image existence re-checked after a tail-truncated build; compose backup for rollback). `IMAGE_TAG`, `PREBUILT_DIR`, `DEPLOY_REMOTE_DIR` and `DEPLOY_OVERRIDE_REL` are required because each stale default has already bitten (cold 481MB sync; wrong override silently changes the production model tiers). `test:deploy-runtime-env-protection` drives the real script through fake ssh/rsync to every refusal gate. Read the header before editing.
- **Since 2026-11-30 the deploy script also does what each round's private wrapper used to do:**
  - **Upload.** The runtime layer is seeded from the running image, then uploaded with `rsync --partial` and retried automatically (`DEPLOY_UPLOAD_TRIES`, default 30). This machine's uplink is about 46 KB/s, and a 51 MB client chunk broke the pipe three times in round 63.
  - **Upload ahead.** `DEPLOY_UPLOAD_ONLY=1` uploads in advance without touching the release directory, the image or the container. The real deploy of the same tag then reuses that directory (`.seed-complete` marker; `--checksum --delete` still makes it byte-equal to the local build).
  - **Log archive.** Before the cutover, the old container's log goes to `~/telemetry-archive/container-pre-<commit>-<time>.log.gz` on the host (0600, checked with `gzip -t`). A failed archive stops the deploy. Manual archiving was forgotten in rounds 41, 43 and 53.
  - **One SSH connection.** All remote calls share one multiplexed connection with keepalives (about 0.3 s per call).
  - **Context pruning.** Build contexts of other tags older than 12 h are removed during the prune step (about 370 MB each). The tag and the context root are validated before any `rm -rf`.
  - **Verified on the real host** without a cutover: archive, seed, then reuse. The first real deploy through this version is the next round's.

### 本机执行纪律（2026-08-16 实测，各栽过 ≥2 次）

- **一轮的顺序（2026-11-30 实测拆解）。** 第六十七轮 4 小时 17 分上线，部署流程本身只占约 10 分钟。其余时间去了这几处：
  - 改了三遍：第一遍改在不运行的模块，全量对照臂（439 份 40 分钟）跑完才发现；
  - 闸门与测量臂抢机器（53 分 vs 单跑 17 分）；
  - 上线前等评审 42 分钟。
  顺序改成：
  1. 定点病例先走实链（约 5 分钟），确认修复真的生效；
  2. 单独跑 `test:deterministic:parallel`（约 9 分钟）；
  3. 全量对照臂只跑一次；
  4. 评审在对照臂出结果后立刻启动，与编译、`DEPLOY_UPLOAD_ONLY=1` 并行，不单独等；
  5. 部署。
  评审仍是发布判据（第四十七轮闸门全绿、逐字复核错误翻倍），剩余部分上线后判完，回滚镜像常备。生产重跑百例只在要交付时做。

- **受治理来源注册表只给数据输入记指纹，不给代码（2026-09-25 起）。** 改 `src/lib/diagnosis-safety.ts` /
  `diagnosis-types.ts` / `tcm-treatment-projects.ts` 不再需要重跑生成器——此前这三份代码的 sha256 登记在
  `clinical-governance-source-registry.json` 里，每改一次安全代码都得重跑两个生成器（同一天栽过两次），
  而实测它们的内容不进任何表格（三份同时改动后重跑，表格逐字节不变，只有哈希在动），指纹只是出处标签。
  改了注册表登记的**数据**源（`src/data/physical-exam-claim-lexicon.source.json`、`tcm-formula-sources.json`
  等）或生成器本身，仍须重跑 `build-clinical-governance-static-tables.mjs` + `build-tcm-governance-tables.py`，
  否则 `test:clinical-governance-tables` 报「表内 … 实际 …」。该套件同时钉住「代码条目不得带指纹、
  src/data 整文件条目必须带指纹」，别把代码指纹加回去。
- **闸门不能与工作流/dev server 并发。** 6G 内存，`test:deterministic` 自带
  `--max-old-space-size=8192`；并发时闸门进程被内存回收直接杀掉，**日志为空、无退出码**——
  这与「跑完了但没写标记」长得一模一样，别把它当成绿。判别：`ps` 里进程没了且日志 0 行 ⇒ 被杀。
- **源码级断言必须自带越界守卫。** 用 `indexOf("};")` 切对象字面量会切过头到下一张表，
  于是「从第一张表里删一项」照样能在第二张表里找到，断言静默空转。
  本仓多个对象以 `} as const;` 结尾。可靠信号是**去重后数量变少**，加一条 Set 大小断言。
- **本机起的桩服务只数模型端点的请求。** t3code 宿主进程会在任何新开的本机端口开始监听后约 250ms
  发一次 `GET /`（`ss -tnp` 实锤）。桩服务若数所有请求，重试计数就偶发多 1——闸门里
  「socket 重试计数 3≠2」那类偶发失败的真因（2026-09-25），不是 keep-alive。
  共用桩在 `scripts/lib/local-model-endpoint.mjs`：只数 `POST …/chat/completions`，其余回 404。
- **每条新断言都要跑反证。** 今天 3 条断言写完是绿的、反证一跑才发现抓不住；
  另有 3 次「照推断直接改」全部改错（判分器关键词、sentinel 丢失、finalize 硬拦 T2）。
  这个代码库判据链很长，读代码形成的直觉可靠度低——以日志与实测数字为准。

## Conventions & gotchas

- **Imports:** `@/*` → `src/*` (tsconfig paths). Match the existing thin-route / logic-in-`lib` split; keep routes validating + streaming only.
- **Open-language detection freeze:** for colloquial red flags, polarity/negation, encounter scope, symptom confirmation, and terminology normalization, a new miss or false positive must produce a governed category example, class-level parity regression with negative controls, and a layer-attribution note. Iterate the semantic prompt by default; do not add a one-phrase surface regex. Deterministic regex additions are limited to numeric thresholds, finite closed sets, and morphological/lexical guards, and the commit must name the applicable exception.
  - **Where those three artifacts live (since 2026-09-26):** one JSON per class under `scripts/fixtures/open-language-classes/` — development set, at least one held-out set written *after* the prompt wording was frozen, negative controls, the layer-attribution note, the measured before/after rates, and one expected semantic judgement per positive. `npm run regress:facts-class-parity` samples every sentence N times against the real facts model (no server needed; a fresh tenant per sample, because the facts cache is keyed on tenant+text). `test:open-language-classes` is the gated deterministic half: the prompt principle is still there, and feeding the recorded correct judgement through grounding → gate withholds dose while the pre-fix judgement does not. Held-out sets are the point: the first wording of the 9/26 fix passed its own development set 60/60 and still missed a held-out phrasing 4/5.
  - **When the defect is in the deterministic layer** (`"mode": "deterministic"` in the fixture), the whole class is measured in the gate instead: sibling parity ("background clause，current emergency" must get the same gate result as the emergency alone, and the emergency alone must not be `ready`) plus controls that must stay `ready`. Before touching a shared deterministic predicate, also replay a real corpus both ways and read every changed sentence: the 9/26 temporal-scope fix was green on its own parity set and still produced 3 false emergencies on real case narratives until the `…病史` form was taken back out.
- **`src/lib/*.server.ts` is a real boundary, not a suffix.** ~25 modules (`emergency-clearance.server.ts`, `icd10-diagnosis-coding.server.ts`, `tcm-classic-evidence.server.ts`, …) are server-only — they read env/secrets, call models, or load governed data. `DiagnosisClient.tsx` is a client component; keep it out of these. New server-only logic gets the suffix.
- **Everything is fail-closed and evidence-bound.** Don't add model calls that emit dose-level prescriptions, guideline/DOI citations, or risk verdicts without a deterministic rule or KB entry behind them.
- **`NEXT_PUBLIC_BASE_PATH`** lets the app mount under a sub-path; it's threaded through `next.config.ts`, `cdss-auth.ts` and `proxy.ts` — respect it when building URLs/redirects.
- **Build/deploy:** `output:"standalone"` (`next.config.ts`); `Dockerfile` + `docker-compose.yml` build the standalone image and pass the env below. `.env*` is gitignored.
- New request bodies go through `readJsonBodyWithLimit` / `readCaseStateRequest` (`src/lib/http-guard.ts`, `diagnosis-request.ts`) for size caps and 413/400 handling — reuse them.
- **Not application source.** In tsconfig `exclude`: `artifacts/`, `deeptest/`, `test-results/` (eval output that churns in `git status`; the latter two may not exist on disk at any given moment) and the vendored `open-code-review-main/`. Also outside the app: `uploads/` (customer-supplied evaluation docs — untracked *and* un-gitignored, so it shows up dirty), and the ~4.6GB of build inputs in `中医补充数据/` (2.3G), `药学基础数据/` (2.3G), `参考/` (150M) — gitignored, kept out of the image, and inventoried by `src/data/external-data-manifest.json` (regenerate with `node scripts/build-external-data-manifest.mjs`; check it before trusting an ingest on a new machine). Don't read any of these for architecture, don't "fix" them, and don't let their diffs into a change you're describing as source-only.
- **`src/data/*.json` are generated**, not hand-maintained (`tcm-knowledge.json`, `tcm-formula-sources.json`, lexicons, evidence corpora, retrieval indexes) come from the `build:*` / `import:*` scripts. Fix the generator, not the artifact. The `*.source.json` files are the curated inputs those generators consume — those *are* hand-edited, and editing one means re-running its build script.

## Stack

Next.js 16 (App Router, Turbopack, `output: "standalone"`) + React 19 + TypeScript 5 (strict); Tailwind CSS 4 + shadcn (`src/components/ui`), lucide-react, react-markdown; zod 4; the `openai` SDK against OpenAI-compatible endpoints (DashScope for Qwen, api.deepseek.com for DeepSeek). **No database**: case state lives in browser localStorage (server-encrypted AES-256-GCM snapshots) plus local JSON knowledge files.

## Deployment basics

- `next.config.ts` sets `output: "standalone"` and global security headers (CSP/HSTS/X-Frame-Options …).
- `Dockerfile` (node:24-alpine, multi-stage) + `docker-compose.yml`; image tags must be immutable `IMAGE_TAG`s. The container refuses to start if `NEXT_PUBLIC_BASE_PATH` / `NEXT_PUBLIC_ENABLE_BROWSER_CASE_PERSISTENCE` differ from build time — changing them needs a rebuild.
- Compose binds `127.0.0.1:3000` by default (`APP_BIND_IP`/`APP_PORT`); production sits behind a TLS-terminating reverse proxy (ties in with `CDSS_TRUST_PROXY_HEADERS`). The real production deploy path is in "Deploy, and proving what's actually running" above; `docs/部署运行手册-20260713.md` predates the green container.

## Environment variables

Set in `.env.local` (see `.env.example`, which annotates every key). **Never read or commit the real `.env.local` / `.env.development.local`.**

- **Primary model:** `AI_TEXT_PROVIDER` (production: `bailian-qwen`), `BAILIAN_QWEN_API_KEY` / `BAILIAN_QWEN_BASE_URL` / `BAILIAN_QWEN_MODEL` for the Qwen family; `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` for the DeepSeek family (the first passes and small tasks run there). Plus the per-stage `PRIMARY_*_MODEL` / `*_REASONING_EFFORT` / `*_THINKING_ENABLED` overrides — see the tier table above, they are not uniform.
- **Adapters:** `GLM_API_KEY` + `GLM_VISION_ENABLED` (tongue vision — enabled unless explicitly `false`; a missing key fails strict health rather than disabling the feature), `EVIMED_API_KEY` / `EVIMED_EVIDENCE_API_KEY` / `EVIMED_GUIDE_API_KEY` (evidence). Both are strict-health dependencies, so neither is truly optional in production.
- **Auth:** `CDSS_API_TOKEN`, `CDSS_REQUIRE_API_AUTH` (default `true`), `CDSS_TRUST_PROXY_HEADERS` (only behind a trusted header-scrubbing proxy — it keys the rate limiters).
- **Crypto (required, and gated by `health?strict=1`):** `CASE_SNAPSHOT_ENCRYPTION_KEY` must be its own random secret, never reused from the access token or a model key; `REASONING_CONTRACT_SIGNING_KEY` signs the reasoning contract.
- **Removed 2026-09-25 (ignored if still set in an old override):** `CDSS_GATE_DISPOSITION`, `RXAI_AUDIT_*`, `RXAI_QUERY_*`, `CDSS_SHOW_RX_AUDIT_SECTION`, `CDSS_CLINICAL_FACTS_REVIEW`, `CLINICAL_FACTS_REVIEW_MODEL`, `CLINICAL_FACTS_ADJUDICATION_MODEL`, `STRUCTURED_QUALITY_REPAIR_ROUNDS`, `PRIMARY_REVIEW_MODEL`, `M02_QUESTION_REVIEW_TIMEOUT_MS`. Suites pin that they are not forwarded by compose or documented in `.env.example`.
- **Security baseline:** the auth cookie is httpOnly (+ Secure in production); login and API are rate-limited; snapshots are encrypted and owner-bound; PHI quasi-identifiers go through `phi-sanitizer.ts` before any model call; prompt-injection defense has its own suite (`test:prompt-injection-defense`).
