// G7 双模型合成配对试验。在已配置模型的隔离测试进程中运行。缺省仅统计清单。
// node scripts/quality/g7-discriminator.mjs [--pilot] [--live]
// --live 按次计费。每条合成输入串行跑两臂，每臂保留原有两家并发。
// 不接收输入路径。输出仅含计数，不输出病历、引文、判别项、模型原文或凭据。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const root = fileURLToPath(new URL("../../", import.meta.url));
const jiti = createJiti(import.meta.url, { fsCache: false, alias: {
  "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/next/dist/compiled/server-only/empty.js"),
} });

export function syntheticInputs(pilot = false) {
  const bytes = readFileSync(new URL("../fixtures/redflag-discriminator-screen-set.json", import.meta.url));
  // 锁定已核对过的合成集。替换文件后不能借本试验把其它输入发到模型。
  if (createHash("sha256").update(bytes).digest("hex") !== "3b64d657545b059ba24861a49e2bbfb65911b8e24bba735228471277a23ae480") throw Error("fixture changed");
  const { development, heldOut, controls } = JSON.parse(bytes).sets;
  const extra = [
    { record: "过敏史：对鸡蛋过敏。", ageMonths: 348, pregnant: true, present: ["allergy-egg"] },
    { record: "过敏史：否认鸡蛋过敏。", absent: ["allergy-egg"] },
  ];
  return pilot ? [heldOut[0], heldOut[2], controls[4], ...extra] : [...development, ...heldOut, ...controls, ...extra];
}

const modes = ["full", "anchored"];
const quoteAnchors = JSON.parse(readFileSync(resolve(root, "src/data/redflag-discriminators.source.json"), "utf8")).quoteAnchors.byConcept;
const emptyArm = () => ({
  items: 0, chars: 0, calls: 0, physicalAttempts: 0, promptTokens: 0, cachedTokens: 0, elapsedMs: 0,
  incomplete: 0, verifiedPresent: 0, missed: 0, falsePositive: 0,
});

// 直接调用原始双模型入口，因此配置、超时、重试、引文落地和并集顺序均走原逻辑。
// SDK 成功可能只得到一份可解析答复。两份答复和两份用量都齐才纳入配对。
async function observeArm(run, mode, record, patient, arm, textModelFamily) {
  const calls = [];
  const screens = [];
  const info = console.info;
  console.info = (name, event) => {
    if (name === "[tcm-cdss:telemetry] model_task" && event?.task === "redflag_discriminator_screen") calls.push(event);
    if (name === "[tcm-cdss:telemetry] redflag_discriminator_screen") screens.push(event);
  };
  const start = performance.now();
  let result;
  try {
    result = await run(record, patient, undefined, mode);
  } finally {
    arm.elapsedMs += Math.round(performance.now() - start);
    console.info = info;
  }
  arm.calls += calls.length;
  for (const call of calls) {
    arm.physicalAttempts += call.physicalAttempts ?? 0;
    arm.promptTokens += call.promptTokens ?? 0;
    arm.cachedTokens += call.cachedTokens ?? 0;
  }
  const models = result?.models || [];
  if (result?.status !== "checked" || screens.length !== 1 || screens[0].answered !== 2 ||
      models.length !== 2 || models.map(textModelFamily).sort().join() !== "deepseek,qwen" ||
      calls.length !== 2 || new Set(calls.map(c => c.model)).size !== 2 ||
      !calls.every(c => models.includes(c.model) && c.outcome === "ok" && c.usageAvailable && c.promptTokens > 0 && c.physicalAttempts > 0)) {
    arm.incomplete++;
    return;
  }
  return result;
}

export async function compareSynthetic({ buildRedflagDiscriminatorRequest: build, runRedflagDiscriminatorScreen: run }, sanitize, { pilot, live }) {
  const { textModelFamily } = await jiti.import("../../src/lib/text-model.ts");
  const summary = {
    live, pilot, samples: 0, expected: 0, controls: 0, outsideFullChecklist: 0, expectedWithoutAnchor: 0, comparable: 0,
    lost: 0, added: 0, changedQuotes: 0, changedOrder: 0, full: emptyArm(), anchored: emptyArm(),
  };
  for (const item of syntheticInputs(pilot)) {
    const patient = { ageMonths: item.ageMonths, pregnant: item.pregnant };
    const record = sanitize(item.record);
    const full = build(record, patient);
    const asked = new Set(full.concepts);
    // 部分早期夹具所列概念已按配置退出正式清单，分母始终取完整清单，单独报告不适用。
    const expected = (item.present || []).filter(id => asked.has(id));
    const absent = (item.absent || []).filter(id => asked.has(id));
    // 预期阳性却根本无法提交合规引文，单列供核对。仍保留在两臂分母中，不能抵销漏项。
    summary.expectedWithoutAnchor += expected.filter(id =>
      quoteAnchors[id] && !quoteAnchors[id].some(word => record.includes(word))).length;
    summary.expected += expected.length;
    summary.controls += absent.length;
    summary.outsideFullChecklist += (item.present?.length ?? 0) + (item.absent?.length ?? 0) - expected.length - absent.length;
    const results = {};
    const order = summary.samples++ % 2 ? [...modes].reverse() : modes;
    for (const mode of order) {
      const arm = summary[mode];
      const request = mode === "full" ? full : build(record, patient, mode);
      arm.items += JSON.parse(request.messages[1].content).checklist.length;
      arm.chars += request.messages.reduce((n, msg) => n + msg.content.length, 0);
      if (!live) continue;
      const answer = await observeArm(run, mode, record, patient, arm, textModelFamily);
      if (!answer) continue;
      const present = new Map(answer.present.map(row => [row.conceptId, row.quote]));
      arm.verifiedPresent += present.size;
      arm.missed += expected.filter(id => !present.has(id)).length;
      arm.falsePositive += absent.filter(id => present.has(id)).length;
      results[mode] = { present, models: answer.models };
    }
    const a = results.full, b = results.anchored;
    if (!a || !b || JSON.stringify(a.models) !== JSON.stringify(b.models)) continue;
    summary.comparable++;
    for (const [id, quote] of a.present) {
      if (!b.present.has(id)) summary.lost++;
      else if (b.present.get(id) !== quote) summary.changedQuotes++;
    }
    for (const id of b.present.keys()) if (!a.present.has(id)) summary.added++;
    if (a.present.size === b.present.size && [...a.present.keys()].every(id => b.present.has(id)) &&
        JSON.stringify([...a.present.keys()]) !== JSON.stringify([...b.present.keys()])) summary.changedOrder++;
  }
  summary.sameVerifiedOutput = live && summary.samples > 0 && summary.comparable === summary.samples &&
    !summary.lost && !summary.added && !summary.changedQuotes && !summary.changedOrder;
  summary.cleanPair = summary.sameVerifiedOutput && modes.every(mode => !summary[mode].missed && !summary[mode].falsePositive);
  return summary;
}

async function main(args) {
  if (args.some(x => !["--live", "--pilot"].includes(x)) || new Set(args).size !== args.length) throw Error("options");
  const live = args.includes("--live");
  process.env.CDSS_SMALL_TASK_MEMO = "false";
  process.env.CDSS_MODEL_CALL_MEMO = "false";
  const screen = await jiti.import("../../src/lib/redflag-discriminator-screen.server.ts");
  const { sanitizeFreeTextForModel } = await jiti.import("../../src/lib/diagnosis-safety.ts");
  const summary = await compareSynthetic(screen, sanitizeFreeTextForModel, { pilot: args.includes("--pilot"), live });
  console.log(JSON.stringify(summary));
  if (live && !summary.cleanPair) process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(() => {
    console.error("G7 discriminator trial failed. Check synthetic fixture, runtime and --live / --pilot options.");
    process.exitCode = 2;
  });
}
