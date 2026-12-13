#!/usr/bin/env node
// 前端包第三次拆分（2026-12-13）：药名身份归一与十八反配对改读服务端核对结果。不调模型、不发外部网络；约 0.7GB 内存。
//
// 本测试证明：
//   A. 路由：/api/tcm-knowledge/herb-safety-facts 只收药名清单，逐字回显，身份与配对和服务端本地实现逐项相同；
//      不合规入参 400；未认证 401、跨站 403（经 src/proxy.ts）；已登记为全局路由且不在模型限流名单里也不调模型。
//   B. 警示分级等价：在约 600 份药名清单上，页面拿到核对结果后的分级与服务端（本地知识库）逐字相同；
//      未拿到（未请求、请求失败、断网、回显不符、版本不符、多字段）时，凡两味以上一律不可执行（L4），
//      且从不低于服务端分级——「未核对」不当作「无配对」（反证：把未核对当空配对会漏判十八反）。
//   C. 工作台同步等价：在约 600 次编辑（改炮制名、删、增、改量、加减行）上，页面用核对结果同步出的处方
//      与服务端本地实现逐字相同；核对结果里没有的药名，身份函数拒答（反证：按字面同名会把「白芍→炒白芍」判成一删一增）。
//   D. 页面结构：医生页面不再引入本地知识实现（prescription-revision / clinical-warning-tier /
//      warning-display-observation / tcm-knowledge / tcm-herb-canonical-identity），工作台提交前必须取得核对结果。
//
// 用法：node --max-old-space-size=1536 scripts/test-rebuild-herb-safety-facts.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
process.env.CDSS_API_TOKEN = "test-herb-safety-facts-token-at-least-32-characters";
process.env.CDSS_REQUIRE_API_AUTH = "true";
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("unexpected network request"); };

const jiti = createJiti(import.meta.url, { alias: {
  "@": SRC,
  "server-only": join(ROOT, "node_modules/next/dist/compiled/server-only/empty.js"),
} });
const lib = (name) => jiti.import(join(SRC, "lib", `${name}.ts`));

let failures = 0;
async function check(name, body) {
  try { await body(); console.log(`ok - ${name}`); }
  catch (error) { failures += 1; console.log(`not ok - ${name}\n  ${String(error?.stack || error).split("\n").slice(0, 6).join("\n  ")}`); }
}

const route = await jiti.import(join(SRC, "app/api/tcm-knowledge/herb-safety-facts/route.ts"));
const facts = await lib("herb-safety-facts");
const { canonicalTcmHerbIdentity } = await lib("tcm-herb-canonical-identity");
const { findTcmHerbPairIncompatibilities } = await lib("tcm-knowledge");
const core = await lib("clinical-warning-core");
const serverObservation = await lib("warning-display-observation");
const browserObservation = await lib("warning-display-observation-browser");
const serverTier = await lib("clinical-warning-tier");
const revisionServer = await lib("prescription-revision");
const revisionCore = await lib("prescription-revision-core");

const post = (body) => route.POST(new Request("https://cdss.example/api/tcm-knowledge/herb-safety-facts", {
  method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body),
}));
// 页面传输层的测试替身：直接调路由处理函数（与页面同一份请求体）。
const routeTransport = async (body) => {
  const response = await post(body);
  return { ok: response.ok, body: await response.json().catch(() => null) };
};

// ─── 语料：知识库药名、别名、炮制写法与十八反成员，按固定种子抽样 ─────────────────────────
const knowledge = JSON.parse(readFileSync(join(SRC, "data/tcm-knowledge.json"), "utf8"));
const pool = [...new Set((knowledge.herbs || []).flatMap((herb) => [herb.name, ...(herb.aliases || [])])
  .filter((name) => typeof name === "string" && name && name.length <= 20))];
const PAIR_MEMBERS = ["甘草", "炙甘草", "生甘草", "海藻", "大戟", "京大戟", "甘遂", "芫花", "川乌", "制川乌", "草乌", "附子",
  "黑顺片", "半夏", "法半夏", "姜半夏", "瓜蒌", "全瓜蒌", "浙贝母", "川贝母", "白蔹", "白及", "藜芦", "人参", "党参",
  "沙参", "南沙参", "丹参", "玄参", "细辛", "白芍", "炒白芍", "赤芍", "苦参"];
let seed = 20261213;
const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const pick = (list) => list[rand(list.length)];
const lists = [
  ["甘草", "海藻"], ["炙甘草", "海藻"], ["制川乌", "法半夏"], ["藜芦", "炒白芍", "人参"], ["丁香", "郁金"],
  ["白芍"], [], [" 甘草 ", "海藻"], ["甘草", "甘草"], ["", "海藻", "甘草"],
];
while (lists.length < 600) {
  const size = 2 + rand(11);
  lists.push(Array.from({ length: size }, () => (rand(3) === 0 ? pick(PAIR_MEMBERS) : pick(pool))));
}

const CASE_BASE = {
  id: "herb-facts", phase: "prescribe", patient: { sex: "男", age: 50 },
  chiefComplaint: "胃脘痛", symptoms: { general: "胃脘痛", tcmFourExams: "" },
  tongue: "", pulse: "", vitals: "", labs: "", pastHistory: "", medicationHistory: "", allergyHistory: "",
  questionRounds: 1, maxQuestionRounds: 1, conversation: [], diagnosis: "", prescription: "", riskAssessment: "",
};
const pairState = (names) => ({ ...CASE_BASE,
  reasoningPrescribe: { stage: "prescribe", formula: { candidates: [{ herbs: names.map((name) => ({ name })) }] } } });

// ─── A. 路由 ─────────────────────────────────────────────────────────────────────────
await check("A1 route echoes the exact list and matches the server implementation item by item", async () => {
  for (const names of lists.filter((list) => list.length > 0).slice(0, 300)) {
    const response = await post({ names });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ["identities", "names", "pairs", "version"]);
    assert.deepEqual(body.names, names);
    assert.deepEqual(body.identities, names.map((name) => canonicalTcmHerbIdentity(name)));
    assert.deepEqual(body.pairs, findTcmHerbPairIncompatibilities(names)
      .map(({ leftDrug, rightDrug, category, basis }) => ({ leftDrug, rightDrug, category, basis })));
    assert.ok(facts.parseHerbSafetyFacts(body, names), "the page parser accepts a genuine response");
  }
});

await check("A2 route rejects malformed lists (400) instead of answering a different question", async () => {
  for (const bad of [{}, { names: [] }, { names: "甘草" }, { names: [1, 2] }, { names: ["x".repeat(65)] },
    { names: Array.from({ length: 201 }, () => "甘草") }, [], { names: null }]) {
    assert.equal((await post(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.ok((await post("{not json")).status >= 400);
});

await check("A3 proxy gates the route (401 without credentials, 403 cross-site cookie) and it is a classified global route", async () => {
  const { proxy } = await jiti.import(join(SRC, "proxy.ts"));
  const url = "https://cdss.example/api/tcm-knowledge/herb-safety-facts";
  const anonymous = await proxy(new NextRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  assert.equal(anonymous.status, 401);
  const { cdssUiCookieValue, CDSS_UI_COOKIE } = await lib("cdss-auth");
  const cookie = `${CDSS_UI_COOKIE}=${await cdssUiCookieValue(process.env.CDSS_API_TOKEN)}`;
  const crossSite = await proxy(new NextRequest(url, { method: "POST", body: "{}",
    headers: { "content-type": "application/json", cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" } }));
  assert.equal(crossSite.status, 403);
  const tokenOk = await proxy(new NextRequest(url, { method: "POST", body: "{}",
    headers: { "content-type": "application/json", "x-cdss-api-token": process.env.CDSS_API_TOKEN } }));
  assert.ok(tokenOk.status < 400, `authenticated request passes the proxy (got ${tokenOk.status})`);
  const { GLOBAL_API_ROUTES } = await lib("api-route-classification");
  assert.ok(GLOBAL_API_ROUTES.includes("src/app/api/tcm-knowledge/herb-safety-facts/route.ts"));
  const routeSource = readFileSync(join(SRC, "app/api/tcm-knowledge/herb-safety-facts/route.ts"), "utf8");
  assert.doesNotMatch(routeSource, /diagnosis-api|callDiagnosisStream|caseState|fetch\(/, "route takes herb names only and calls no model");
});

// ─── B. 警示分级 ─────────────────────────────────────────────────────────────────────
await check("B1 with verified facts the page profile equals the server profile; without them ≥2 herbs is non-executable and never lower", async () => {
  facts.resetHerbSafetyFactsForTest();
  let unverifiedChecked = 0;
  for (const names of lists) {
    const state = pairState(names);
    const server = serverObservation.resolveWarningDisplayProfile(state);
    assert.deepEqual(server, serverTier.deriveCaseWarningProfile(state));
    const before = browserObservation.resolveWarningDisplayProfile(state);
    if (names.length >= 2 && !facts.cachedHerbSafetyFacts(names)) {
      unverifiedChecked += 1;
      assert.equal(before.level, "L4");
      assert.equal(before.executable, false);
      assert.ok(before.reasons.includes(core.HERB_PAIR_UNVERIFIED_REASON));
      assert.ok(core.warningLevelRank(before.level) >= core.warningLevelRank(server.level));
    }
    if (names.length > 0) assert.ok(await facts.requestHerbSafetyFacts(names, routeTransport));
    assert.deepEqual(browserObservation.resolveWarningDisplayProfile(state), server);
  }
  assert.ok(unverifiedChecked > 500, `${unverifiedChecked} unverified lists`);
  // 反证：若把「未核对」当成空配对，十八反会被漏判。
  const clash = pairState(["甘草", "海藻"]);
  assert.equal(serverTier.deriveCaseWarningProfile(clash).level, "L4");
  assert.notEqual(core.deriveCaseWarningProfileWithPairs(clash, []).level, "L4", "counter-proof: empty pairs would miss the clash");
});

await check("B2 failures, outages and mismatched responses keep the list unverified", async () => {
  facts.resetHerbSafetyFactsForTest();
  const names = ["甘草", "海藻", "当归"];
  const genuine = (await routeTransport(JSON.stringify({ names }))).body;
  const variants = [
    async () => { throw new Error("offline"); },
    async () => ({ ok: false, body: genuine }),
    async () => ({ ok: true, body: null }),
    async () => ({ ok: true, body: { ...genuine, names: ["甘草", "当归", "海藻"] } }),
    async () => ({ ok: true, body: { ...genuine, names: ["甘草", "海藻"] } }),
    async () => ({ ok: true, body: { ...genuine, version: "tcm-herb-safety-facts-v0" } }),
    async () => ({ ok: true, body: { ...genuine, extra: true } }),
    async () => ({ ok: true, body: { ...genuine, identities: genuine.identities.slice(1) } }),
    async () => ({ ok: true, body: { ...genuine, pairs: [{ ...genuine.pairs[0], severity: "HIGH" }] } }),
    async () => ({ ok: true, body: { ...genuine, pairs: "none" } }),
  ];
  for (const transport of variants) {
    assert.equal(await facts.requestHerbSafetyFacts(names, transport), undefined);
    assert.equal(facts.verifiedHerbPairs(names), "unverified");
    assert.equal(browserObservation.resolveWarningDisplayProfile(pairState(names)).executable, false);
  }
  // 另一份清单的真实结果不能顶替当前清单。
  await facts.requestHerbSafetyFacts(["甘草", "当归"], routeTransport);
  assert.equal(facts.verifiedHerbPairs(names), "unverified");
  assert.equal(facts.verifiedHerbIdentity(names), undefined);
  assert.equal(await facts.requestHerbSafetyFacts(Array.from({ length: 201 }, () => "甘草"), routeTransport), undefined);
  assert.ok(await facts.requestHerbSafetyFacts(names, routeTransport));
  assert.equal(browserObservation.resolveWarningDisplayProfile(pairState(names)).level, "L4", "the verified clash still blocks");
});

// ─── C. 工作台同步 ───────────────────────────────────────────────────────────────────
const RENAMES = [["白芍", "炒白芍"], ["甘草", "炙甘草"], ["半夏", "法半夏"], ["白术", "炒白术"], ["地黄", "熟地黄"],
  ["川乌", "制川乌"], ["柴胡", "醋柴胡"], ["当归", "当归身"], ["黄芪", "炙黄芪"], ["山药", "炒山药"]];
const herbRow = (name, index) => ({
  name, processing: undefined, dose: `${6 + (index % 5) * 3}g`, role: ["君", "臣", "佐", "使"][index % 4],
  prescriptionRole: `对应病机${index}`, targetKind: "pathogenesis_node", targetRef: `P${1 + (index % 2)}`, structureRole: null,
  targetPathogenesis: `病机${index}`, function: `功用${index}`, decoctionRequirement: index % 3 === 0 ? "先煎" : undefined,
  isToxic: false, verificationTier: "verified", doseSource: "pharmacopoeia", verificationReasons: ["已核"],
  evidence: { evidenceLevel: "governed_rule", source: "《中药学》", confidence: "高" },
});
const candidateOf = (names) => ({
  name: "测试方", constructionType: "named_formula", herbs: names.map(herbRow),
  baseFormulas: [{ name: "测试方", source: "《测试》", matchedIngredientCount: names.length }],
  formulaSource: { evidenceLevel: "governed_rule", source: "《测试》", confidence: "高" },
  decoction: { method: names.map((name) => `${name}同煎`).join("；"), doseCount: "7剂" },
  therapyMatch: names.map((name) => `${name}主治`).join("；"), applicable: `${names[0] || ""}适用`, notApplicable: `${names[1] || ""}慎用`,
  formulaAnalysis: "",
});

await check("C1 page synchronization with verified identities equals the server implementation; unknown names are refused", async () => {
  facts.resetHerbSafetyFactsForTest();
  let edits = 0;
  let renamedAsSame = 0;
  for (const base of lists.filter((list) => list.length >= 2).slice(0, 300)) {
    const unique = [...new Set(base.map((name) => name.trim()).filter(Boolean))].slice(0, 8);
    if (unique.length < 2) continue;
    const [from, to] = pick(RENAMES);
    const originalNames = rand(4) ? [...unique.slice(0, -1), from] : unique;
    const original = candidateOf(originalNames);
    const variants = [
      original.herbs.map((herb) => herb.name === from ? { ...herb, name: to } : herb),
      original.herbs.slice(1),
      [...original.herbs, herbRow(pick(PAIR_MEMBERS), 9)],
      original.herbs.map((herb, index) => index === 0 ? { ...herb, dose: "30g" } : herb),
    ];
    const modifications = [
      { trigger: "腹胀", targetPathogenesis: "气滞", action: "加", herbName: to, doseOrHandling: "9g", reason: "理气", riskNote: "" },
      { trigger: "纳差", targetPathogenesis: "脾虚", action: `加${originalNames[1]}`, doseOrHandling: "9g", reason: "健脾", riskNote: "" },
    ];
    for (const edited of variants) {
      edits += 1;
      const names = revisionCore.editedPrescriptionIdentityNames(original.herbs, edited, modifications);
      assert.ok(await facts.requestHerbSafetyFacts(names, routeTransport));
      const identity = facts.verifiedHerbIdentity(names);
      assert.ok(identity);
      assert.deepEqual(revisionCore.synchronizeEditedCandidate(original, edited, identity),
        revisionServer.synchronizeEditedCandidate(original, edited));
      assert.deepEqual(revisionCore.filterModificationsForEditedHerbs(modifications, original.herbs, edited, identity),
        revisionServer.filterModificationsForEditedHerbs(modifications, original.herbs, edited));
      assert.throws(() => identity("不在清单里的药名"), /herb_identity_unverified/);
      if (originalNames.includes(from) && edited.some((herb) => herb.name === to) && canonicalTcmHerbIdentity(from) === canonicalTcmHerbIdentity(to)) {
        renamedAsSame += 1;
        // 反证：按字面同名会把炮制名改动判成「原方药味被删」。
        const literal = revisionCore.synchronizeEditedCandidate(original, edited, (name) => String(name).trim());
        assert.notDeepEqual(literal, revisionServer.synchronizeEditedCandidate(original, edited));
      }
    }
  }
  assert.ok(edits > 1000, `${edits} edits`);
  assert.ok(renamedAsSame >= 8, `${renamedAsSame} processed-name renames that the knowledge base treats as one herb`);
});

// ─── D. 页面结构 ─────────────────────────────────────────────────────────────────────
await check("D1 the doctor page no longer imports local knowledge implementations and gates the workbench on verified identities", async () => {
  const page = readFileSync(join(SRC, "app/diagnosis/DiagnosisClient.tsx"), "utf8");
  for (const banned of ["@/lib/prescription-revision\"", "@/lib/clinical-warning-tier\"", "@/lib/warning-display-observation\"",
    "@/lib/tcm-knowledge\"", "@/lib/tcm-herb-canonical-identity\"", "@/lib/tcm-herb-identity\""]) {
    assert.ok(!page.includes(`from "${banned}`), `page imports ${banned}`);
  }
  const audit = page.slice(page.indexOf("const runEditedAudit = async"), page.indexOf("const runEditedAudit = async") + 2600);
  assert.match(audit, /requestHerbSafetyFacts\(identityNames, postHerbSafetyFacts\)/);
  assert.ok(audit.indexOf("verifiedHerbIdentity(identityNames)") < audit.indexOf("buildReasoningWithEditedHerbs("),
    "identities are verified before the revised prescription is built");
  assert.ok(audit.indexOf("if (!requestIsCurrent()) return;") < audit.indexOf("verifiedHerbIdentity(identityNames)"),
    "a stale edit is dropped after the asynchronous check");
  // 2026-12-13：页面改经 *-browser 入口引共用的状态转换（*-core），新进闭包的这几个模块同样不得引知识表实现。
  for (const file of ["warning-display-storage", "warning-display-binding", "followup-display-state", "warning-display-observation-browser",
    "warning-display-observation-core", "clinical-warning-core", "prescription-revision-core", "herb-safety-facts",
    "followup-display-state-core", "followup-display-state-browser", "warning-display-storage-core", "warning-display-storage-browser",
    "safety-view", "safety-view-case", "diagnosis-safety-text"]) {
    const source = readFileSync(join(SRC, "lib", `${file}.ts`), "utf8");
    assert.doesNotMatch(source, /from "\.\/(?:tcm-knowledge|tcm-herb-canonical-identity|tcm-herb-identity|clinical-warning-tier|prescription-revision|warning-display-observation)"/,
      `${file}.ts must stay knowledge-free`);
  }
});

globalThis.fetch = realFetch;
if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall herb-safety-facts checks passed");
