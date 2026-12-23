// 第一一五轮清理包：库存读取三态（有库存 / 没有库存 / 读超时）在遥测里分开计数，交付内容不变。合成数据，不连网络。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createJiti } from "jiti";

const directory = mkdtempSync(join(tmpdir(), "cdss-r1115-clean-"));
process.env.CDSS_DRUG_INVENTORY_PATH = join(directory, "inventory");
process.env.CDSS_DRUG_INVENTORY_READ_BUDGET_MS = "50";
const jiti = createJiti(import.meta.url, { alias: { "@": `${process.cwd()}/src`, "server-only": `${process.cwd()}/node_modules/next/dist/compiled/server-only/empty.js` } });
const inventory = await jiti.import("../src/lib/drug-inventory.server.ts");

let checks = 0, failures = 0;
async function check(id, title, fn) {
  checks++;
  try { await fn(); console.log(`✓ ${id} ${title}`); } catch (error) { failures++; console.error(`✗ ${id} ${title}\n${error.stack || error}`); }
}
const events = [];
const pipes = [];
const originals = { info: console.info, warn: console.warn };
console.info = (tag, value) => { if (tag === "[tcm-cdss:inventory] clinical_read") events.push(value); else originals.info(tag, value ?? ""); };
console.warn = (tag, value) => { if (tag === "[tcm-cdss:inventory] read_budget_exceeded") events.push({ warned: value }); else originals.warn(tag, value ?? ""); };

const snapshot = (customerId) => JSON.stringify({
  schemaVersion: inventory.DRUG_INVENTORY_SCHEMA_VERSION, customerId, inventoryVersion: "v1", importedAt: new Date().toISOString(), source: "synthetic",
  coverage: { herb: "synced" }, items: [{ kind: "herb", name: "黄芪", canonicalName: "黄芪", available: true }],
});
const save = (customerId) => {
  const file = inventory.drugInventoryPath(customerId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, snapshot(customerId));
};

await check("1.1", "有库存与没有库存各记一次，视图内容与此前相同", async () => {
  events.length = 0;
  save("hosp-r1115-loaded");
  const loaded = await inventory.inventoryAvailabilityView("hosp-r1115-loaded");
  assert.equal(loaded.inventoryLoaded, true);
  assert.equal(loaded.statusOf("黄芪", "herb").availability, "in_stock");
  const absent = await inventory.inventoryAvailabilityView("hosp-r1115-none");
  assert.equal(absent.inventoryLoaded, false);
  assert.deepEqual(events.map((event) => event.result), ["loaded", "absent"]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ["customerHash", "durationMs", "result"], "只带结果、耗时和诊所哈希");
    assert.match(event.customerHash, /^[0-9a-f]{32}$/);
    assert.ok(Number.isFinite(event.durationMs) && event.durationMs >= 0);
  }
  assert.doesNotMatch(JSON.stringify(events), /hosp-r1115|黄芪/, "遥测不带诊所编号原文或药名");
});

await check("1.2", "读超时单独记 timeout，交付内容与没有库存逐字相同，读完后下一次照常用上", async () => {
  events.length = 0;
  const customerId = "hosp-r1115-slow";
  const file = inventory.drugInventoryPath(customerId);
  mkdirSync(dirname(file), { recursive: true });
  // 命名管道：读取一直不返回，直到有人写入，用来稳定地制造超时。
  execFileSync("mkfifo", [file]);
  pipes.push(file);
  const timedOut = await inventory.inventoryAvailabilityView(customerId);
  const absent = await inventory.inventoryAvailabilityView("hosp-r1115-none-2");
  assert.equal(JSON.stringify(timedOut), JSON.stringify(absent), "超时仍按没有库存交付");
  assert.equal(timedOut.inventoryLoaded, false);
  assert.deepEqual(events.filter((event) => event.result).map((event) => event.result), ["timeout", "absent"]);
  assert.ok(events.some((event) => event.warned), "原超时告警保留");
  // 先打开写端（有读端在等，能打开），再用普通文件换掉管道路径，之后的读取不会再挂住。
  const writer = await open(file, "w");
  writeFileSync(`${file}.next`, snapshot(customerId));
  renameSync(`${file}.next`, file);
  await writer.writeFile(snapshot(customerId));
  await writer.close();
  for (let turn = 0; turn < 100; turn += 1) {
    if ((await inventory.inventoryAvailabilityView(customerId)).inventoryLoaded) break;
    await new Promise((next) => setTimeout(next, 10));
  }
  assert.equal(events.at(-1).result, "loaded");
});

// 断言失败时读端还挂着：非阻塞打开写端放它们走，套件才能退出而不是卡住闸门。
for (const file of pipes) {
  try { closeSync(openSync(file, constants.O_WRONLY | constants.O_NONBLOCK)); } catch { /* 没有读端在等。 */ }
}
console.info = originals.info;
console.warn = originals.warn;
rmSync(directory, { recursive: true, force: true });
console.log(JSON.stringify({ suite: "r1115-clean", checks, failures }));
if (failures) process.exitCode = 1;
