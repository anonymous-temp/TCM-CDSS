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

