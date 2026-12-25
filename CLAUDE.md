# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

> **Next.js 16 — read before writing framework code.** Per AGENTS.md, this is not the Next.js in your training data. The bundled docs are the source of truth: `node_modules/next/dist/docs/` (e.g. `01-app/01-getting-started/16-proxy.md`, `01-app/04-glossary.md`). The most consequential rename here: **there is no `middleware.ts`** — request gating lives in `src/proxy.ts`, which exports `proxy()` + `config.matcher`.
>
> **This file is the single source of project guidance.** AGENTS.md (read by other coding agents) carries only the Next.js notice, a pointer here and a few hard rules; until 2026-09-25 it was a parallel Chinese copy of most of this file and the two had drifted apart in at least six places. Update this file, not a second copy.
>
> **History lives in `docs/history/`** (start with `docs/history/INDEX.md`): what each round did, measured and shipped. `(history: NNN)` below points to a file there. This file holds only what is true now and has a byte budget (60,000, enforced by `test:claude-md-budget`).

## What this is

中医 CDSS — an outpatient Traditional Chinese Medicine clinical decision support "copilot". A doctor enters a case (一诉五史 / vitals / 四诊 / labs); the system does red-flag screening, gap-driven follow-up, western + TCM diagnosis, pathogenesis breakdown, candidate herbal/patent-medicine prescriptions, prescription-risk warnings, and follow-up planning. It is **advisory only** — every conclusion must trace to a patient fact, a deterministic rule hit, or a knowledge-base/evidence entry, or be explicitly marked "证据不足/待检索". Never let the model output hard verdicts, fabricated citations, or bypass the deterministic safety layer.

## Commands

```bash
npm run dev                 # next dev; root → /diagnosis; login at /login
npm run lint                # eslint --max-warnings=0
npm run typecheck           # tsc --noEmit with the heap it needs; bare tsc runs out of memory
npm run test:<name>         # ONE suite. This is how you iterate; list: node scripts/run-deterministic-regression.mjs --list
npx jiti scripts/test-<name>.mjs                   # same suite without npm
npm run test:deterministic:parallel                # every suite, 2 at a time, lists all failures at the end (~9 min idle)
npm run test:deterministic                         # sequential, stops at the first failure
npm run test:deterministic:fresh-artifacts         # the 4 suites that read local archives, with the archives ignored
npm run verify:release      # THE gate: typecheck + lint + test:deterministic + fresh-artifacts (no build)
npm run build:source-digest # digest of src/lib + src/app/api + src/data
# need a running server or real models; not in the gate
BASE_URL=… CDSS_API_TOKEN=… npm run verify:deployed-image     # commit + digest + strictReady + one live call per model family
BASE_URL=… CDSS_API_TOKEN=… npm run regress:prod-smoke
BASE_URL=… CDSS_API_TOKEN=… npm run regress:tcm-cdss          # golden baseline over HTTP
npm run regress:facts-class-parity                 # open-language classes against the real facts model
npm run regress:redflag-discriminator-screen       # red-flag reader, development / held-out / controls
node scripts/regress-customer-shape.mjs <cases.json> <outDir>  # full chain in the customer's request shape
```

- There is no jest or vitest. About 445 suites under `scripts/test-*.mjs` import `src/lib` directly and assert with `node:assert`. The array in `scripts/run-deterministic-regression.mjs` is the registry; its comments say which defect each suite pins. Read them before you weaken an assertion.
- The runner refuses to start if a `test:*` script is neither registered nor listed in `NOT_IN_GATE`, or if a suite reads `artifacts/` without being declared in `scripts/lib/gate-local-state.mjs`.
- Runner options: `--only=a,b`, `--jobs=N`, `--keep-going`, `--min-free-mb=M`, `--report=FILE`.
- The golden baseline has known failures: 14 of the 20 seen on 2026-11-02 pin doctrine that has since changed. Compare against a run of the production build, never against zero (history: 046). Against a remote host the local environment needs the same tenant variables (`CDSS_API_CLIENT_ID`, `CDSS_API_CUSTOMER_IDS`, `CDSS_DEFAULT_CUSTOMER_ID`, `CDSS_CUSTOMER_ID` from the static list), or thousands of assertions fail for that reason alone (history: 003).

## Architecture

### What to trust

`docs/*.md` mostly describe a LangGraph rebuild (`/api/tcm-cdss/run`, SSE) that was never built. The code is a linear M01–M05 pipeline streaming Markdown + NDJSON. The one binding document is `docs/中医CDSS-对外接口文档.md`: the customer integrates against it. Every behaviour change a caller can see gets a changelog row there, and `test:api-doc-field-parity` compares it with real responses.

### The caller

Nearly all traffic comes from the customer's HIS gateway, not from our page. Test in both shapes (history: 014, 026, 038).

- The record arrives in `symptoms` under Chinese keys (现病史, 既往史, 婚育史, 体格检查 …). Follow-up answers arrive in `conversation` as assistant question + user text; a skip is one user message 「本次未能确认，请继续现场评估」.
- Later requests of a case often drop keys the first one had, omit the lineage on red-flags, and send `herbCountPreference` only on prescribe. A re-run usually omits the earlier questions and answers. The server fills these from memory (see Speed and replay); the customer is not asked to change.
- Their panel shows the Western **primary** diagnosis and its basis, never the Western differentials. It shows a red banner when `clinicalFacts.redFlags` is non-empty and hides, but stores, a red-flag prescription. They check 病机, 复诊计划 and 中成药 in the raw JSON. Panel text we never returned is theirs: search the response archive before accepting a complaint (history: 039, 042, 055, 062).
- Some adults arrive with age 0 (`age-zero-plausibility.ts`), some records with no age or sex at all.

### Request flow

Routes under `src/app/api/` are thin (validate, gate, prompt, stream); logic is in `src/lib/`. `DiagnosisClient.tsx` drives the page. A new route must be added to `src/lib/api-route-classification.ts` and stay under the matcher in `src/proxy.ts`.

| Route (`/api/diagnosis/…`) | Stage | What it does now |
| --- | --- | --- |
| `collect` | M01 | Structures free text; a tongue image goes to `deepseek-flash` vision. Only `GLM_VISION_ENABLED=false` rejects uploads; there is no silent fallback |
| `question` | M02 | At most one question, or `decision=proceed` when nothing is worth asking or the gate is red (production sets `CDSS_M02_PROCEED_WHEN_SETTLED=true`; the code default is false). Two samples of the question, narrow checks for repeats, two-part stems and overlapping options, then a deterministic finalizer. Starts the no-answer precompute |
| `question/interpret` | M02 | Deterministic attribution of answers; kept for API callers, the page does not use it |
| `red-flags` | — | Gate result, top-level `redFlags` / `advisories` copied from `safetyGate`. For API callers `clinicalFacts.redFlags` is non-empty exactly when `safetyGate.status` is `red_flag`. Starts the precompute for an answered case |
| `diagnose` | M03 | Western and TCM halves generated in parallel, narrow checks, textbook/school anchoring, projection, final 辨证依据, signature |
| `prescribe` | M04 | Prescription proposal, compile, repair or salvage, authored modifications, final review, signature. 409 without an actionable M03 |
| `assess` | M05 | Risk verdict is deterministic. Follow-up text is model-written per case, checked against `tcm-patient-instruction-prohibitions.source.json`, with a template fallback; it speaks to the patient |
| `post-prescription-risk` | — | Re-checks a prescription edited in the workbench (十八反十九畏, dose, regimen, current medicines). The receipt's old audit vocabulary (`rxaudit_disabled` …) is frozen |
| `emergency-clearance`, `terminology/confirm`, `snapshot`, `his-scheme` | — | Doctor's clearance of an urgent hold; confirmation of one syndrome or ICD-10 mapping; encrypted snapshot; HIS export |
| `safety-view`, `/api/tcm-knowledge/herb-safety-facts` | — | Page only: gate and permission results without shipping the rules to the browser |
| `health`, `/api/model-health` | — | Non-strict health is free and computes `strictReady` from configuration; `?strict=1` and `?check=1` make live, billed calls |

Others: `/api/auth/access`, `/api/customers/register`, `/api/drug-inventory[/availability]`, `/api/tenant-audit`, `/api/tcm-knowledge/{search,herb-function,drug-catalog}`.

A signature that does not verify is annotated and rebound, never refused. A missing M03 is still 409 (interface doc V2.31).

### Model layer — `src/lib/diagnosis-api.ts`

| Work | Model | Notes |
| --- | --- | --- |
| First passes: M02, both M03 halves, M04 | `deepseek-flash` | `json_object` only, so the server validates every reply against the provider schema (`checkNonStrictStructuredContent`) |
| Fallback when a first pass breaks the schema or the connection | M02: `qwen3.8-flash`; M03: one strict tool call on DeepSeek, then `qwen3.8-flash`; M04: same-model redraw raced against `qwen3.8-flash` | Same prompt, strict JSON Schema |
| M03 repair rounds | `qwen3.8-max` | |
| M04 repair rounds | production `deepseek-flash` (override), code default `qwen3.8-max` | No new repair round after 20 s (`M04_REPAIR_START_CUTOFF_MS`) |
| Clinical facts | `qwen3.8-max`, single pass | Do not move to DeepSeek; see Tried and rejected |
| Red-flag discriminator reader | `deepseek-flash` + `qwen3.8-flash`, union of positives | |
| Small tasks, medicine planner, modification authoring, final review, M05 | `deepseek-flash`; cross-vendor checks on `qwen3.8-flash` | |
| Closed questions with probabilities | Bailian `decision-model` | Second screen only; never in the safety layer; failure means the old path |

- Endpoint and key are resolved **by model family** (`textModelConfigForModel`). `AI_TEXT_PROVIDER` stays `bailian-qwen`. Thinking is off everywhere; a stream with only `reasoning_content` is an error.
- **NDJSON contract:** `{"content":"…"}\n` per chunk, `{"content":"[END]"}\n` at the end, errors as `{"error":"…"}\n`. Everything a stage emits follows it.
- **Time limits:** connect 90 s, idle 60 s, total 180 s per stream; 180 s for all of M03 or M04 including repairs. A repair round must respect the deadline and stop when it re-sends the same prompt. At most 8 structured stages run at once.
- `deepseek-flash` is an alias the provider re-points without notice (last seen 2026-12-14). Its speed varies about twofold by hour. Look at tokens per second by hour, and at the daily table, before blaming a release (history: 099).
- DeepSeek rejects `json_object` requests whose messages never say "json"; `withJsonWord` adds it. When a prompt asks for list items back, ask for their text, not their index: models renumber, and a check died silently for sixty rounds that way (history: 076, 099).
- What the model no longer writes is listed in `SERVER_OWNED_FIELD_NAMES`. Stage time is output length: before adding a field, count its tokens (history: 012).

### Speed and replay

- **Stage-result reuse** (`stage-result-coalescing.server.ts`): the same record content for the same tenant, stage and build joins the running computation or replays the finished one for 30 days. Case ids, timestamps and workflow fields are not in the fingerprint. The computation outlives the caller's connection; degraded results are not kept.
- **Model-call memo** (`model-call-memo.server.ts`): the exact request to a model replays its stored complete reply, across builds and tenants. This is the only source of determinism. Temperature 0 is not deterministic.
- **Regeneration:** `x-cdss-regenerate: 1` replays like a normal request. `force` redraws only the stage's main call and gives it the previous output as its baseline, so it is not an independent sample. To measure variance run locally with `CDSS_REGENERATION_ANCHOR=false` and `CDSS_REGENERATE_FRESH_SCOPE=all` (history: 070).
- Reuse, memo, follow-up memory, lineage entries, modification authoring, 辨证依据 rewrite and the decision model default **on when `NODE_ENV=production`** and off elsewhere; the final review is off in code and switched on in the production override. A local dev server therefore does not behave like production.
- **Precompute** (`no-answer-precompute.server.ts`): M02 starts M03 → M04 for "no answer" over loopback; red-flags starts them for an answered case. Loopback requests are neither patched nor recorded by the memories below; patching them once broke every match (history: 093).
- **Input memory:** `case-input-continuity.server.ts` (keys dropped by later requests, 30 min), `input-vitals-recovery.server.ts` (vitals sent as `{"ValueKind":3}`), `case-followup-memory.server.ts` (asked and answered questions, 12 h).
- **Prefetch:** evidence, recall, planner and the lineage pick start in the previous stage; M05 is authored from the predicted delivered prescription while M04 is still writing (`m05_followup_lookup`); M04's row checks, and then its tail (final review, herb functions, item screen, top-up; `CDSS_M04_TAIL_WARMUP`, `m04_tail_warm`), start while the main call is still writing; the M03 final review is sent when the TCM half is written (`CDSS_M03_REVIEW_EARLY`; `CDSS_M03_REVIEW_PREFETCH` is the older, later point), and the M04 top-up and finishing computation run while the authoring review is awaited (`CDSS_M04_TOPUP_EARLY`, `CDSS_M04_TAIL_REUSE`); these three are on in production only (history: 100). A prefetch must send byte-identical messages, and needs its own time limit (history: 096, 099).
- **One Node process serves everyone.** Pure computation blocks every other clinic, so heavy lookups are memoized (`pure-memo.ts`) and finalization yields (`event-loop-yield.ts`) (history: 095).

### Optional steps after the main call

Each has a switch and telemetry; `false`/`off` restores the previous behaviour without a rebuild.

- M02: `CDSS_M02_LEAN_OUTPUT`, `CDSS_M02_QUESTION_CONSENSUS`, `CDSS_M02_NARROW_CHECKS`, `CDSS_M02_EARLY_FACTS`.
- M03: textbook disease pick (`CDSS_TEXTBOOK_DISEASE_PICK`), 经方 patterns (`CDSS_JINGFANG_PATTERN_PICK`), name checks (`CDSS_WESTERN_NAME_EVIDENCE_CHECK`, `…_VISIT_REASON_CHECK`, `…_ESTABLISHMENT_CHECK`), Western basis written after the name is final (`CDSS_WESTERN_BASIS_AUTHORING`), patient-claim check, visit-reason and disease-point redraws, method coverage, `CDSS_M03_FINAL_RATIONALE` (syndrome half only, records with both tongue and pulse), element closure (`CDSS_M03_ELEMENT_CLOSURE_V2`, default `observe`: logs only).
- M04: `CDSS_M04_MODIFICATION_AUTHORING`, `CDSS_M04_MODIFICATION_FIT`, `CDSS_CLINICAL_ITEM_SCREEN`, `CDSS_M04_GENERAL_FORMULA_BASE` (general formulas for unlocked cases), `CDSS_TREATMENT_CARD_REVIEW`, `CDSS_HERB_CAUTION_CHECK`, `CDSS_FINAL_CONSISTENCY_REVIEW`.
- **Decision model at technique points** (`decision-shadow.server.ts`, `decision-role-defaults.ts`): each point is off, shadow or on (`CDSS_DECISION_ROLES="点名=on"`; `CDSS_DECISION_ROLE_DEFAULTS=off` drops the registered defaults). 21 points exist; only `textbook_disease_prefer` is registered on. `polarity_assist`, `formula_candidate_rerank`, `similar_case_relevance`, `CDSS_M04_TOPUP_SKIP_SETTLED` and `CDSS_TERMINOLOGY_CONCEPT_TARGETS=backstop` are all wired behind switches and measured default off (history: 100, 101). Being right on a narrow question is not enough to register a point: ask whether it redraws records it does not act on, and whether the step it replaces also enforces product doctrine.
- The final review runs just before projection. For M03 it may touch pending items, TCM differentials, 待查 and the Western basis; for M04 the 方义, patent medicines (delete only) and herb text. It must not touch 病机 columns, 治法 or the two rationales (history: 088).
- Outside evidence (EviMed) in the prompts is the guide search only. Drug labels feed checking rules from the two local label libraries and are not in the M03/M04 prompts (`CDSS_EVIDENCE_INSTRUCTION_QUERY=check`, the default; `narrative` restores the label section) (history: 100). The literature search is off (`CDSS_EVIDENCE_LITERATURE=on` restores it), and stored evidence snapshots lose a section that is off when they are read. Soft limit 2.5 s for M03 and 0.5 s for M04. A source that fails a fixed control query is skipped and re-checked every 30 s (`CDSS_EVIDENCE_OUTAGE_SKIP`). Western drug labels come from the local index first (`local-western-medicine-index.json`, `CDSS_LOCAL_WESTERN_LABELS`); EviMed is asked only for a drug the index lacks (history: 099).

### Deterministic safety — `src/lib/diagnosis-safety.ts`

The model never decides safety. Every stage calls `withSafetyGate(caseState)` first.

- **Detection never blocks.** Red flags, missing items and scope hits are shown in a server-built banner; M03 and M04 still generate in full (history: 008).
- **Dose is given by default** (D4, `clinical-permission-policy.ts`). A red flag gives `limited_dose` with `formalAdoption: "blocked"` until a doctor clears it. Pregnancy, lactation, anticoagulants, organ failure and similar give `limited_dose` with doctor confirmation. Only two things withhold it: a child whose age stage cannot be determined, or an age conflict inside the record (`non_dose_only`); a missing chief complaint is `blocked`. Rollback `CDSS_DOSE_CONSISTENCY=false`; an explicit `CDSS_REDFLAG_DOSE_AUTHORIZATION` overrides it, so leave that unset (history: 033).
- **Herb-level conflicts are removed one by one** with the reason in `notApplicable`: 十八反 and 十九畏 pairs (lower role goes), population and allergy bars, regulated herbs, herbs that cannot be decocted. A sole 君 goes only if a 臣 can take over; never below 3 herbs. `m04-salvage.ts` must register every rejection code, so one defect cannot void a page (history: 069, 092).
- **Red-flag sources:** deterministic text and vital rules; NICE/MTS discriminators (`redflag-discriminators.source.json`: a model reads, code decides, every text concept needs quote anchors); facts from the model.
- **The facts layer only adds.** It can raise risk, never cancel a deterministic finding, and each quote must align to the record. With `CDSS_REDFLAG_EXPLICIT_ONLY` on, `possible` findings do not become red flags; their 24/48 h advice goes into the follow-up instead (history: 014, 093).
- **Tiers of urgency:** now or today (red flag), 24 h, 48 h, 3 days, 2 weeks. The pathways are in `priority-evaluation-windows.source.json`; one function writes the first follow-up sentence for the page, M04 and M05.
- **Assertion status is a value:** present, denied, unassessed (「是否…尚未询问」), someone else's, past. Unknown is never negative. A wrong denial is deleted, not rewritten into 「有X」 (history: 030).
- **An exemption from a red flag needs positive evidence for the benign reading.** Otherwise judge as before (history: 099). The 12/24 precision rules (isolated low diastolic, a cured old episode's dyspnoea, seconds-long chest pain under 40 with a normal ECG, a borrowed severity word) are behind `CDSS_REDFLAG_PRECISION` (default on).
- **Who a sentence is about:** a relative who reports, accompanies, brings in, gives medicine (`母亲给的华法林`) or "发现其…" is not the subject, and neither is one after 按/据/由/被 (`informantBefore/After` in `current-medication-reading.source.json`). Only a specific kinship term explicitly self-reporting (`丈夫诉自己胸痛`, `母亲说自己一直吃华法林`; never generic 家属, never `本人`, never after a listener verb or multi-relative list) counts as the relative's own (`relativeSelfReportEnd`); self-report carryover across commas requires a complete disease statement. A relative takes a medicine only with positive evidence (`relativeSubjectAt`); when unsure it is the patient's (history: 100, 101).
- **Children** (`pediatric-dose-rule.ts`): age-fraction ceilings, prohibited and caution lists, decoction volumes; herbs without a pharmacopoeia range are capped too. Vital signs are age-banded below 12.
- **Pregnancy has tiers:** recorded or possible → all ChP 孕妇禁用/忌用/慎用 herbs out; trying to conceive → 禁用 out, 慎用 annotated; unknown status, women 15–49 → 禁用 out plus one generic line; sex unknown → a note only. A stopped period with pain or bleeding counts as possible pregnancy.
- **Active bleeding or haemorrhage not excluded:** no 活血化瘀 herbs, 止血 first. **Antithrombotics in use:** neither 活血化瘀 nor 化瘀止血 herbs.
- **While a red flag is unresolved** the prescription is still returned, 治则 leads with 急则治标, and no patent or Western medicine is recommended; the reason is stated (history: 047).
- **Textbook 【使用注意】:** a herb the model added outside the chosen formula is removed singly when the record shows its 忌服/不宜 condition; the formula's own herbs are only annotated (history: 076, 089).
- **川乌/草乌:** only 制 forms, never under 18, never in modifications, one aconite-family herb per prescription, not with recorded hypertension, heart disease or reduced renal function (`aconite-family.ts`).
- Case data always passes `sanitizeCaseStateForModel` / `sanitizeFreeTextForModel`. New clinical words that the PHI scrubber takes for names go into `phi-clinical-lexical-grammar.source.json` as a closed group, measured both ways.

### Knowledge base — `src/data/`

- `*.json` are generated. Edit the generator or its `*.source.json` input, then rebuild. After a catalog, identity or formula change: `build-formula-original-compositions.py` → `build-tcm-governance-tables.py` → `build-tcm-formula-core-herbs.mjs` → `build:nihaisha-fusion` → `build:classic-evidence-index` (history: 065). `tcm-knowledge.json` itself cannot be fully rebuilt: one of its inputs is gone (history: 009).
- **Dose order:** 药典 dose → 药典 decoction route → `tcm-herb-nonpharmacopoeia-dose.source.json` (reference only). Ordinary herbs above the ceiling are capped and say so; toxic herbs are never capped automatically.
- **A formula is name + book.** `tcm-formula-original-compositions` holds what the original book writes and is the only authority for 「原方」. Same-name formulas of other books are never borrowed; an ambiguous lookup returns nothing. The locked name may be another writing of the same book's formula (`governedFormulaCompilationRow`).
- **Herb identity** (`tcm-herb-identity-supplements.json` overrides the generated index): unreviewed aliases can turn one herb into another. Aliases are not evidence that a word in a sentence is a herb. Preparation prefixes have one table, `tcm-herb-preparation-morphology.source.json`.
- **Textbook table** (`tcm-textbook-syndromes.ts`): 病—证—治法—方—加减 rows cut verbatim. The model picks the disease from the closed list; a matching row anchors names, method and formula. A row may not add cold, heat, deficiency or an organ the model did not write. A syndrome name without a mechanism (肺气上逆证 …) locks no formula.
- **Western certainty:** `western-diagnostic-criteria.source.json` decides. A name whose required tests or course are missing is 「X待查」; a clinically diagnosable disease is written as established. Name and basis must agree.
- New knowledge needs a verbatim quote and a source. No clinician is available to sign entries off, so verification means original text or two web sources (history: 007).

### Lineage (流派)

`tcmLineagePreference`: `unrestricted` plus 经方, 温病, 脾胃, 丹溪, 温补, 扶阳. Unrestricted requests must stay byte-identical when lineage code or data changes.

- `src/data/lineage-entries/<code>.json` is built from 86 works, every quote checked against its text. Seven more lineages are built but neither shipped nor selectable.
- Per case: a model reads the school's formula index → proposes statements with pairs (sign, record quote) → the server verifies the pairs → matching entries reach M03 → a formula the model chooses from the school's books is verified the same way and locked **by book**. `applicable` is the model's judgement; an honest "does not fit" is a pass.
- School-only formulas carry `scope: "lineage"` and are invisible to every shared reader.
- The library is rarely the limit; losses are in nomination and in keeping the formula. Measure by following one case through every step (history: 086).

### Customer inventory

Inventory only orders and labels (院内有货 / 缺货 / 库存外用药). It never filters, never fails a request and never reaches the signed payload. Name cleaning is for availability only. A read that misses its 300 ms budget means "no inventory". Per-kind `coverage`: a kind that was never sent is unknown, not out of stock (history: 011).

### Delivered surface and rewrite rules

- `delivered-surface.ts` projects the payload last, before signing. It must be idempotent; prescriptions copy the signed M03 instead of deriving it again; the Markdown is rendered from the projected payload.
- **Rewrites are suspect.** Measured against the model's own text, rules that change diagnosis prose mostly damaged it and prescription rules mostly helped. Each switchable step asks `rewriteAllowed("<ruleId>")`. `V1_DISABLED_REWRITES` in `pipeline-mode.ts` lists those switched off, with the measurement. `CDSS_V1_REWRITE_ON` / `_OFF` flips one without a rebuild (history: 091, 099).
- **Direction:** one writer per field, settled before the text that depends on it. Drop a whole clause or keep it; never cut words out of a sentence. Trust what the model wrote; what the server adds needs evidence (a 兼证 the server adds must pass the 《中医诊断学》 count, the model's own only a contradiction check). A quality check must never void a page.
- Before changing delivered wording, replay it over saved outputs **and** rerun the prescribe-side contract. Chain evidence must stay literal record text, and a label clean-up once turned 11 of 100 cases into non-dose pages (history: 076).
- Modification rows, medicines and precautions go through shared predicates at compile, authoring and delivery. Use the exported one.
- The page shows only fields the customer scores (`clinician-page-view.ts`); payload, API and HIS export are not trimmed.

### Request archive and retention

- `request-archive.server.ts` stores request and response bodies of the 11 clinical routes, AES-256-GCM, one file per Beijing day, joined by `exchangeId`. Login, inventory and registration bodies are never stored. At the size cap the oldest whole days are deleted (default 4 GB, official host 100 GiB).
- The key derives from `CASE_SNAPSHOT_ENCRYPTION_KEY`. **Rotating that key makes the archive, stage results and memo unreadable.**
- Read it inside the container with `scripts/request-archive-export.mjs`. Customer records stay on the official host; nothing is copied to this machine. Operations: `scripts/retention/README.md`.

### Auth and rate limits — `src/proxy.ts`, `src/lib/cdss-auth.ts`

- `proxy()` gates `/`, `/diagnosis` and `/api/:path*`. API callers send `x-cdss-api-token` or a Bearer token plus their customer id; browsers get an httpOnly cookie from `/api/auth/access`. Never add an unauthenticated bypass.
- The 9 model routes allow 60 POSTs per 10 minutes per token + clinic. The bucket is in memory, so it assumes one instance. Inventory pushes are not limited by the server; the customer keeps to 8 concurrent and 10 per second.

## Hosts and deploy

### Official host: production

`ssh tcm-official`, 182.92.85.54, `https://182.92.85.54/tcm-cdss/`, 4 cores, 7.3 GB. Everything of ours is under `/data/tcm-cdss` (its `README.md` has the operations notes) (history: 085).

- `current` → `releases/<tag>`; `release-ops/official.override.yml` holds the model tiers and production switches; `.env.prod.runtime` and `.cdss-api-token.sha256` are 0600. `IMAGE_TAG=<tag> /data/tcm-cdss/compose.sh up -d|ps` is the only way to run compose. Container `tcm-cdss-tcm-cdss-1` on 127.0.0.1:3020, volume `tcm-cdss-prod_tcm-cdss-runtime`.
- What is running: `/api/diagnosis/health` or the `current` link, not this file.
- Timers: `tcm-certbot-renew` (six-day IP certificate, twice a day), `tcm-cdss-retention` (copies stage results, memo, audit and logs every 2 h), `tcm-cdss-watch` (every 15 min; alerts only reach `notify.log` until a webhook is set), `tcm-cdss-review-daily` (11:17 Beijing, writes `metrics/table.md`; read it at least weekly).
- It cannot reach Docker Hub. Keep the local `node:24-alpine` image; a new Node version has to be streamed over.
- `/data/tcm-cdss/backup/baseline/` holds the measurement baselines and `/data/tcm-cdss/retention/` the customer's records. Never clean them up.

### Tencent host: test environment only

82.156.128.153 (`ssh evimed`), shared with other projects; it has carried no customer traffic since 2026-12-14.

- Its QA tree runs the full gate, typecheck and the prebuild when this machine has no memory for them. Never run `next build` next to other projects' load there: it took the host down twice.
- `scripts/deploy/*` default to this host's paths. For the official host pass every parameter below.
- Its TLS certificate has expired; set `NODE_TLS_REJECT_UNAUTHORIZED=0` for probes against it only. Kill exact PIDs only; a broad `kill` once hit another project's container (history: 093).

### Release steps

```bash
node scripts/build-source-digest.mjs      # .digest of the JSON
scripts/deploy/prebuild-local.sh <clean-worktree> <TAG> <COMMIT> <DIGEST> <STAMP>
# DEPLOY_UPLOAD_ONLY=1 with the same variables uploads ahead of time and changes nothing on the host
IMAGE_TAG=<TAG> PREBUILT_DIR=… DEPLOY_HOST=182.92.85.54 DEPLOY_USER=root DEPLOY_KEY=~/.ssh/tcm_official \
DEPLOY_SEED_DIR=/data/tcm-cdss/releases/<current tag> DEPLOY_REMOTE_DIR=/data/tcm-cdss/releases/<TAG> \
DEPLOY_OVERRIDE_REL=release-ops/official.override.yml DEPLOY_RUNTIME_ENV=/data/tcm-cdss/.env.prod.runtime \
DEPLOY_TOKEN_BASELINE_PATH=/data/tcm-cdss/.cdss-api-token.sha256 DEPLOY_PROJECT=tcm-cdss \
DEPLOY_PREBUILT_CTX_ROOT=/data/tcm-cdss/prebuilt DEPLOY_LOG_ARCHIVE_DIR=/data/tcm-cdss/telemetry-archive \
  scripts/deploy/deploy-green-inplace-prebuilt.sh
```

- **Order:** gate → prebuild → Tencent host → checks there → the owner's approval → official host at night.
- **The scripts refuse** a dirty tree, a prebuilt package whose commit or digest differs, a changed runtime env, a token that differs between compose, container and baseline, too little disk or memory, and a failed log archive. The prebuild boots the standalone server and needs `Ready in`. The deploy needs three `running 0` reads, otherwise it restores the previous image. Read the script headers before editing.
- `node_modules` in the build tree must be a real directory, not a symlink: that crash-looped production twice. The digest depends on whether the LFS corpus is the real file or its pointer; build, deploy and verify from trees that agree.
- After a deploy to the official host move `current` to the new release.
- **Three checks after every deploy:** `verify:deployed-image` (non-zero, or "could not prove it", means the deploy failed), `regress:prod-smoke`, and the customer's 10 standard cases on hospital-b (every stage 200, standard disease and syndrome, all dosed, no red flag), then a browser smoke of the page.
- **60 calls per 10 minutes also applies to tests.** A smoke run and the 10 cases share a window: use the other tenant (hospital-a / hospital-b) or wait. A 429 or a status 0 is not a product failure; look in nginx's log before counting it.
- **Scheduled release:** upload ahead, then a T3 scheduled task at about 02:30 Beijing runs the round's `cutover-official*.sh` (deploy, checks, automatic return to the previous image on a server-side failure). A `deploy/HOLD` file stops it. The release commit must stay HEAD of a clean tree until it has run.
- **Rollback:** previous image **and** its compose file (`docker-compose.yml.pre-<commit>`), then point `current` back. A new switch default with an old image has bitten before. Prefer an environment switch when one covers the problem.
- Everything that reads image contents at runtime uses `process.cwd()`; webpack rewrites `new URL(…, import.meta.url)`.

## Measurement and release criteria

- **Paired arms.** Run the production build with `x-cdss-regenerate: force` on an empty memo, then replay a copy of that memo with the new code (`1`, `CDSS_STAGE_RESULT_REUSE=false`, `CDSS_MODEL_CALL_MEMO=true`, `CDSS_MODEL_CALL_MEMO_PATH` = the copy). Timed-out calls are not stored, so the baseline is the first replay of the production arm. Outputs then differ only where code or a prompt differs. Never let a `force` arm write a shared memo. Mount the real inventory, or the prompts differ (history: 059, 095).
- **Start arms inside the code tree** (`src/data` is read through `process.cwd()`), with production switches on, and from a frozen worktree.
- **Blind review only the cases that differ,** old and new in random order, key kept apart. Reviewers are Gemini 4 Neon and Fable; no longer qwen4-max. Compare rounds only under the same reviewer: the same text flips in about 7% of judgements, and strictness between reviewers varies more than any change we ship.
- **Check the review panel first.** Several "defects" were rendering: `[object Object]`, missing vitals, missing gate result. Panels need the gate and the follow-up answers.
- **Real records are the test material:** the customer's archive on the official host, their evaluations, public primary-care records. Any tuning set needs unseen cases next to it.
- **A gate change** is replayed on the real inputs **and** on the public corpus (17,270 cases), live build against new build, and every lost red flag is read by hand. A green gate and a real-input replay both missed three lost classes (history: 099).
- **Every new assertion has a counter-proof:** undo or mutate the change and see it fail. If it stays green, either the mutation did not reach the executed path or another guard masks it. Fix the test, do not assume.
- **Open-language classes** live in `scripts/fixtures/open-language-classes/` (see Conventions).
- **Model text against delivered text:** `scripts/audit/model-vs-delivered.py` with a capture preload shows what the server changed. Use it before adding or keeping a rewrite. `scripts/audit/delivered-payload-consistency.mjs` checks the raw JSON, which rendered panels hide.
- **Trace the live path before fixing.** Fixes went into modules that no longer run, and ordering bugs only show in a live chain, not in unit tests or replays of final state (history: 071, 078).
- **After every release** read the acceptance rate of each optional step and count empty delivered fields. Steps have been dead for weeks with every call `ok`: a refusal falls back silently (history: 058, 096, 099).
- **A step that races the clock is measured with the clock running.** Offline it is an upper bound (history: 099).
- **A change to a prompt section that every record carries redraws every record.** Count the changed conclusions on the customer chains before calling it an improvement: guide filtering changed 6 of 72 syndromes that way (history: 100).
- **Latency:** report the official host's numbers by path (skipped, no question, answered), never the idle test host with a fixed pause (history: 097).
- **The customer's acceptance standard** (P0/P1 lines and the one-veto red lines) is in history 019; their evaluations are scored on 20 items per record. The standing release check is their 10 standard cases against the standard answers.
- **Saturated measures decide nothing:** the customer's 1.1 rubric under qwen, the deterministic scorer, a green gate. A merged build once doubled the reviewers' errors with all suites green (history: 058).
- **Always run the safety audit on an arm:** dose over the ceiling or over 2×, 十八反十九畏 including modifications, pregnancy, children, organ failure, antithrombotics. Every count must be 0.
- The complaint ledger (`scripts/audit/customer-class-scan.py` and the scanners on the official host) may only go down on the customer's own records.

## Standing owner decisions

| Date | Decision |
| --- | --- |
| 08-01 | Detection never blocks generation (history: 008) |
| 09-16 | No second-model reviewer of M03/M04 as a gate (history: 007) |
| 09-28 | Inventory is a reference; recommend in-stock first, never fail for lack of it (history: 011) |
| 09-28 | Home acupoint care follows the 2013 national specification, moxibustion included; none for exterior or pure blood-deficiency natures (history: 007, 038) |
| 09-29 | No clinician sign-off is available: verify against original texts or the web; keep model-written content instead of gating it (history: 007) |
| 10-13 | **The interface is frozen:** names, structure, enums and call order stay. A field may stop carrying content or be written better. Remove only what the customer explicitly rejects (history: 014) |
| 10-13 | Content is written by the model for the case, not stitched from templates (history: 014) |
| 10-14 | A value that is already documented may simply be switched on, e.g. `decision=proceed` (history: 015) |
| 10-14 | Trying to conceive gets a dose; 35.0–35.5 ℃ with a consciousness change is a red flag (history: 015) |
| 10-21 | The page shows only what the customer scores; the payload is not trimmed (history: 023) |
| 10-24 | Unknown pregnancy status removes only 孕妇禁用 herbs (history: 027); 11-30: unknown sex adds a note only (history: 078) |
| 10-26 | D4: red flags and special populations still get a dose. A non-dose page is not a way out (history: 032, 033) |
| 11-14 | Modifications answer findings the patient has now. No standby 「若见」 rows; 11-18: as many as the record supports, even none (history: 055, 062) |
| 11-18 | Under antithrombotics neither 活血化瘀 nor 化瘀止血 herbs (history: 060, 062) |
| 11-19 | Improvements need no change on the customer's side (history: 063) |
| 11-22 | First passes stay on `deepseek-flash` (history: 067); 12-04: never `deepseek-v4-pro` (history: 080) |
| 11-27 | 治法 is shown as four-character items with the textbook source; the interface field keeps the textbook wording (history: 074) |
| 11-28 | Hand- or AI-corrected text is never presented as system output (history: 075) |
| 11-29 | Stop patching case by case. Solve by structure and class; report what only a stronger model can fix. The simulated 100-case set is not rerun routinely (history: 077) |
| 12-01 | The model writes herb functions and modification reasons within a knowledge floor (history: 079) |
| 12-08 | 制川乌, 制草乌, 制天南星 are dosed at the pharmacopoeia dose when the formula's baseline has them (history: 087) |
| 12-11 | Deterministic rules enforce safety red lines only; textbook advice annotates (history: 089) |
| 12-13 | Customer cases, logs and reviews are kept long term, only on the official host (history: 900) |
| 12-15 | The v1 pipeline is the base; damaging rules are removed one class at a time, by measurement (history: 090) |
| 12-15 | A recommended prescription contains neither 十八反 nor 十九畏. Workbench edits only warn (history: 092) |
| 12-15 | 「胸闷N年，近N月加重」 is not a red flag (history: 092); chest **pain** worsening within two months still is (history: 093) |
| 12-15 | Blind review by Gemini / Fable, not qwen4-max (history: 091, 099) |
| 12-16 | Semantic `possible` findings do not raise red flags; 24/48 h advice goes into the follow-up. Test host first, official host after the owner's approval (history: 093) |
| 12-17 | Facts extraction stays on `qwen3.8-max` (history: 080, 097) |
| 12-22 | Unregistered clinics are not let in on the customer's token. The server's password login stays open (history: 099) |
| 12-23 | No mechanism that only pays off when the upstream is fast (history: 099) |
| 12-23 | EviMed literature search is not queried by default (`CDSS_EVIDENCE_LITERATURE=on` restores it); in production since the 12/24 release |

Open, for the owner: HIS export marks a case `candidateStatus: invalid` whenever patent or Western medicines are listed (history: 013); staging fundus bleeding by course (history: 099).

## Tried and rejected

Each was built or measured. Do not retry without a new argument.

| What | When | Result |
| --- | --- | --- |
| Rebuilt middle layer (`CDSS_PIPELINE=v2`) | 12-15 | Five versions, 17 wins to 32 against production, twice the errors, slower; deleted (history: 090, 095) |
| Second-model review of M03/M04 | 09-16 | Demanded repair 84% of the time, withheld doses, no benefit (history: 007) |
| Facts extraction on `deepseek-flash` or `qwen4-max` | 09-11, 12-04, 12-17 | Misses red flags, over-calls, 3–8% or most replies invalid (history: 007, 080, 097) |
| Decision model as reviewer of modifications, or to pick the syndrome | 12-18 | Lost 11:18 and 1:6 (history: 098) |
| Decision model filtering guide evidence, as a default | 12-24 | 91% against 28% right per item, but it rewrites the evidence section and so redraws every record: 6 of 72 customer syndromes changed. Behind its switch (history: 100) |
| Decision model as second checker for method coverage and herb cautions | 12-24 | Right on the narrow question; let in incidental methods and cautions against the formula's own herbs (history: 100) |
| Two drafts, pick one; consult opinion | 12-23 | Good offline; live 3.5 s slower and the second draft hardly ever in time (history: 099) |
| Reasoning effort on first passes, even `low` | 11-29, 12-23 | p50 46–58 s (history: 077, 099) |
| Shorter prompts; dropping the example herb lists | 09-28, 12-23 | No faster, hard errors 22 → 49; 30:77 (history: 007, 099) |
| Reordering small-task prompts for cache hits | 12-17 | Changed the picks (candidates in 56 → 22 cases); order is pinned (history: 097) |
| DeepSeek strict tools for first passes | 09-27 | Not really strict on large schemas, 2 s slower (history: 007) |
| Voting or AND-ing samples | 10-27, 11-02 | Double cost; two-of-two is the least stable rule. The memo solves repeats (history: 036, 044) |
| 病机 columns from a single source, or written with the rationale | 11-16, 11-29 | Lost blind review three times (history: 059, 077) |
| Element closure `enforce`; new 兼证 from elements | 11-18, 12-23 | Voids pages; five of six additions poor (history: 061, 099) |
| Counting key points to withdraw a 兼证 the model wrote | 12-23 | 2:19 (history: 099) |
| M03 in two passes; 方义 rewritten from the final table; closed-set modifications | 11-16 | Never finished in time, or emptied the column (history: 058, 059) |
| Aligning the analysis text to the conclusion; rewriting 辨病依据 | 12-15 | 26:54 and 7:57 (history: 091) |
| Pasting textbook mechanisms, web results or more evidence into prompts | 10-18, 11-29 | Hardly used, no gain (history: 018, 077) |
| Vector retrieval for lineage formulas | 12-06 | 29 of 48 against 40 for a model reading the index (history: 082) |
| Bulk ingest of a two-vendor reread | 12-07 | 37% real errors; only entries checked one by one went in (history: 084) |
| Stronger "use the school's formula" wording | 12-08 | No gain, more forced fits (history: 086) |
| Most common syndrome for sparse records | 12-16 | 11:19, three times the hard errors (history: 094) |
| Admitting the model's named formula after a cross-check | 12-16 | 14:19 (history: 095) |
| Asking M02 before facts are read when they only say clarify | 12-16 | 2:10 (history: 094) |
| Starting M04 before M03 is final | 12-17 | Same input in only 22% of cases (history: 097) |
| Precomputing both answers of a question | 12-17 | Twice the calls for one case in five (history: 096) |
| Execution-order switches `CDSS_OVERLAP_TCM_REDRAW`, `CDSS_PREFETCH_FINAL_FUNCTIONS`, `CDSS_PREFETCH_RATIONALE_CLAIMS` | 12-15 | No measurable gain; off (history: 092) |
| Server trimming of herb count | 10-27 | Forbidden by the customer; the count is a suggestion to the model (history: 036) |
| Rewording 「脉象：X」 at delivery | 11-29 | Broke literal evidence checks; rolled back (history: 076) |

## 本机执行纪律

这台机器 4 核、约 7 GB 内存，几个会话共用。

- **一轮的顺序：** 定点病例先走实链 → 单独跑闸门 → 全量对照臂只跑一次 → 评审与预编译、提前上传并行 → 部署。慢在返工和抢机器，不在部署（history: 903）。
- **重活一次一件。** 闸门、测量臂、预编译、dev server 不同时跑；评审与生产共用百炼额度，量生产耗时和红旗时不评审。
- **进程没了且日志 0 行，是被内存回收杀了，不是绿。** 判断成败看日志里的结论，不只看退出码：冒烟脚本断线也曾以 0 退出。
- **内存不够：** 优先在腾讯机 QA 树跑；本机可加临时 zram，用完撤掉。`oom_score_adj` 只给重活本身，不给等待脚本。
- **磁盘先看 `df`。** `/home` 和根分区都写满过。大产物放根分区真实目录；临时交换文件不放 `/home`；预编译一出 `PREBUILD_OK` 就删 `.next/cache`。
- **`pkill -f` / `pgrep -f` 会匹配到自己所在的 shell**（含 ssh 里的远端 shell）。先用 `ps | grep "[x]"` 记下 PID，再另起一条命令按 PID 杀。
- **部署、闸门、预编译不套前台 `timeout`，** 也不挂后台后结束回合；长任务留在当前回合里等完，确需脱离时用 `setsid nohup`。
- **`git worktree add` 和 `cd` 要确认成功再往下走。** `cd 失败 && git merge` 曾在主检出里执行。测量用冻结的 `git worktree --detach`；闸门在主检出里跑时，改动放到另一个工作树。
- **硬链接副本不是快照：** 原地写会改到所有链接。代码真复制，只把只读的 `src/data`、`node_modules` 硬链接。LFS 大文件不进硬链接快照。
- **软链目录用 `ln -sfn`。** `ln -sf` 曾在 `node_modules` 里造出自指链接，把生产弄成重启循环。
- **LFS：** `tcm-classic-text-evidence-tcmoc.jsonl` 有真实文件和指针两种状态，摘要不同；`git ls-files` 加 rsync 会用指针盖掉真实文件，同步时排除它。非 ASCII 文件名用 `git ls-files -z`。
- **`ssh` 会吃掉循环的标准输入，** `while read` 里的 ssh 要加 `-n` 或把清单一次传过去。
- **本机桩服务只数 `POST …/chat/completions`**（`scripts/lib/local-model-endpoint.mjs`）：宿主进程会探测新端口。
- **源码级断言切片要防越界，** 切完核对去重后的数量。
- **改了受治理的数据源要重跑生成器**（`build:tcm-governance-tables`），否则 `test:clinical-governance-tables` 报错；代码文件不登记指纹。
- **评审省着用：** 先跑确定性扫描，再用 Gemini / Fable 盲评两臂不同的病例；Claude 子代理逐份阅卷费额度，只看被标出的病例（history: 075）。
- **派工人或接手别人的分支：** 按文件划分归属，读 diff 不只读报告，合并后重跑实链。套件全绿不等于修对（history: 058, 074, 087）。
- 每轮改完、审完就停下汇总，由业主定下一轮；新发现只记录，不顺手修。

## Conventions and gotchas

- **One predicate, one place.** The most common defect here is the same question answered by two pieces of code: compile and final check, page and API, name and alias. Export the predicate and use it everywhere. Do not add a rule for a single record.
- **Imports:** `@/*` → `src/*`. `src/lib/*.server.ts` (about 120 modules) are server-only: secrets, model calls, governed data. The page must not import them. Its bundle has a 512 KB budget, so mark module-level memos `/* @__PURE__ */`.
- **Open-language freeze.** For colloquial red flags, negation, scope and symptom wording, a miss or false alarm is fixed as a class: a fixture with a development set, a held-out set written after the wording was frozen, negative controls and a note on which layer was wrong. Prefer the semantic prompt. Deterministic regexes only for numeric thresholds, finite closed sets and morphological guards; the commit names which. `test:open-language-classes` is the gated half.
- **Word lists of three or more Chinese terms do not go into code** (`test:clinical-vocabulary`); put them in `src/data/*.source.json`. Prompts and visible text carry no engineering words (`test:doctor-vocabulary`).
- **Prompts are built from the sanitized case state.** Tests must use the same seam, or they never see what the scrubber removed (history: 007).
- **A prompt sentence has side effects.** Banning a phrase in one instruction has removed an unrelated sentence elsewhere. Fix wording at delivery or re-measure (history: 040).
- **`.max(n).catch([])` empties a whole list** when it is one too long. Truncate before the schema (history: 060).
- **Everything is evidence-bound.** No model call may emit doses, citations or risk verdicts without a rule or knowledge entry behind it.
- `NEXT_PUBLIC_BASE_PATH` is built in; respect it in every URL. It and `NEXT_PUBLIC_ENABLE_BROWSER_CASE_PERSISTENCE` need a rebuild to change.
- Request bodies go through `readJsonRequest` / `readCaseStateRequest` / `readJsonBodyWithLimit` (size caps, gzip, archive).
- **Not application source:** `artifacts/`, `deeptest/`, `test-results/`, `uploads/`, `open-code-review-main/`, and the build inputs `中医补充数据/`, `药学基础数据/`, `参考/` (inventory: `external-data-manifest.json`). A fresh worktree lacks the ignored ones; some generators need them linked in.
- `STATUS` at the repo root is a local progress file. Leave it out of commits.

## Stack

Next.js 16 (App Router, `output: "standalone"`), React 19, TypeScript 5 strict, Tailwind CSS 4 + shadcn, zod 4, the `openai` SDK against DashScope (Qwen) and api.deepseek.com. No database: case state is in the browser and encrypted snapshots; server state is files under `/app/runtime-data`. `Dockerfile` is node:24-alpine; image tags are immutable. Security headers are set in `next.config.ts`.

## Environment variables

`.env.example` annotates every key. **A switch reaches the container in one of two ways.** `docker-compose.yml` forwards about half of them from the host's runtime env file; every other switch (about 130, most rollback switches among them) is set in the release override file's `environment:` map, which always reaches the container whatever compose forwards (checked on the test host 2026-12-23: set, `printenv` in the container, removed, file byte-identical again). So "set `CDSS_X=false`" in this file means: put it in the override file, then compose `up -d`. **Never read or commit `.env.local` / `.env.development.local`.**

- **Models:** `AI_TEXT_PROVIDER=bailian-qwen`; `BAILIAN_QWEN_*` for Qwen and the decision model; `OPENAI_*` for DeepSeek (first passes, small tasks, vision). Per stage: `PRIMARY_{QUESTION,DIAGNOSE,PRESCRIBE}_MODEL`, `…_REPAIR_MODEL`, `PRIMARY_STRUCTURED_FALLBACK_MODEL`, `CLINICAL_FACTS_MODEL`, `CONTROLLED_TERMINOLOGY_MODEL`, `MEDICINE_PLANNER_MODEL`.
- **Evidence and vision:** `EVIMED_*`, `TONGUE_VISION_PROVIDER` (`deepseek`; `glm` is the rollback).
- **Auth and tenants:** `CDSS_API_TOKEN`, `CDSS_REQUIRE_API_AUTH`, `CDSS_API_CLIENT_ID`, `CDSS_API_CUSTOMER_IDS`, `CDSS_CUSTOMER_JIT_*` (default 100 clinics; production is set to 20,000), `CDSS_TRUST_PROXY_HEADERS` (only behind a proxy that scrubs headers).
- **Crypto:** `CASE_SNAPSHOT_ENCRYPTION_KEY` (its own random secret) and `REASONING_CONTRACT_SIGNING_KEY`. Both are required for `strictReady`.
- **Set only in the production override:** `PRIMARY_PRESCRIBE_REPAIR_MODEL=deepseek-flash`, `CDSS_M02_PROCEED_WHEN_SETTLED=true`, the clinic quota, the 100 GiB archive cap.
- **Removed, no effect if still set:** `CDSS_PIPELINE`, `CDSS_GATE_DISPOSITION`, `RXAI_AUDIT_*`, `RXAI_QUERY_*`, `CDSS_SHOW_RX_AUDIT_SECTION`, `CDSS_CLINICAL_FACTS_REVIEW`, `CLINICAL_FACTS_REVIEW_MODEL`, `CLINICAL_FACTS_ADJUDICATION_MODEL`, `STRUCTURED_QUALITY_REPAIR_ROUNDS`, `PRIMARY_REVIEW_MODEL`, `M02_QUESTION_REVIEW_TIMEOUT_MS`.

## How to record a round

1. Write `docs/history/NNN-rRRR-topic.md` with the next free number below 900: what was asked, what changed, what was measured, what shipped where, what was left. Add its row to `docs/history/INDEX.md`. Do not edit older files.
2. Change this file only for a rule that now holds for everyone, an owner decision, or an approach that was measured and rejected: one line each, with `(history: NNN)`. Replace the line it overturns instead of adding a second one.
3. Correct the architecture text when behaviour changed. Write what is, not what it used to be.
4. Run `npm run test:claude-md-budget`. When the budget is tight, move detail to the round's file.
